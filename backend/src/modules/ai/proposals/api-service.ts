import type {
  ProposalDecision,
  ProposalItem,
  ProposalList,
  ProposalStatus,
} from "@chatdukan/shared";
import { writeAudit } from "../../../audit/audit-log.js";
import type { TxRunner } from "../../../db/pool.js";
import { HttpError } from "../../../problem.js";
import type { Outbox } from "../../../jobs/outbox.js";
import type { ToolRegistry } from "../tools/registry.js";
import { proposalApprovedEvent } from "./events.js";
import type { DecidedStatus, ProposalApiRepo, ProposalRow } from "./api-repo.js";
import type { PriceContextPort } from "./price-context.js";
import { priceChangeOf, priceVariantIdOf } from "./price-context.js";

export interface ProposalsService {
  list(userId: string, shop: { id: string }, status?: ProposalStatus): Promise<ProposalList>;
  get(userId: string, shop: { id: string }, id: string): Promise<ProposalItem>;
  /** `permissions` are the ones of the verified membership of the person who decides. */
  decide(
    userId: string,
    shop: { id: string; permissions: readonly string[] },
    id: string,
    decision: ProposalDecision,
    requestId?: string,
  ): Promise<ProposalItem>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableProposalsService: ProposalsService = unavailable<ProposalsService>();

const iso = (d: Date | string): string => (d instanceof Date ? d.toISOString() : d);
const isoOrNull = (d: Date | string | null): string | null => (d === null ? null : iso(d));
const notFound = (): HttpError => new HttpError(404, "proposal_not_found", "Proposal not found");

export const toProposalItem = (r: ProposalRow): ProposalItem => ({
  id: r.id,
  tool_key: r.tool_key,
  summary: r.summary,
  status: r.status,
  status_reason: r.status_reason,
  input: r.input,
  agent_id: r.agent_id,
  run_id: r.run_id,
  evidence_count: r.evidence_count,
  decided_by: r.decided_by,
  decided_at: isoOrNull(r.decided_at),
  executed_at: isoOrNull(r.executed_at),
  created_at: iso(r.created_at),
  expires_at: iso(r.expires_at),
  expired: r.expired,
});

/** The refusals of migration 36 (CD052 to CD055) as clear answers. Anything else goes to the error handler (a 500 with no detail). */
export function mapProposalDbError(err: unknown): unknown {
  const code =
    typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  switch (code) {
    case "CD054":
      return new HttpError(403, "forbidden", "You may not decide proposals in this shop");
    case "CD055":
      return new HttpError(409, "proposal_expired", "This proposal has expired");
    case "CD052":
    case "CD053":
      return new HttpError(
        409,
        "proposal_not_waiting",
        "This proposal is no longer waiting for a decision",
      );
    default:
      return err;
  }
}

const TARGET: Record<ProposalDecision, DecidedStatus> = {
  approve: "approved",
  reject: "rejected",
  cancel: "cancelled",
};

/**
 * Deciding on action proposals (phase 33C-3a). Every call is ONE shop transaction by the verified user; the route has already checked `ai.use`
 * (reading) or `ai.approve` (deciding) and the database checks `ai.approve`, the person, the state and the expiry again (trigger of migration 36).
 * Approving also needs the permission the TOOL itself needs (docs/05 section 7.2 rule 2): a person who may not do the thing may not approve it.
 * A decision takes the row for update first, so two people deciding at once cannot both win. The audit row keeps the tool key and the states,
 * never the input. An approval also writes the outbox event that makes the worker run it (33C-3b-1, `execute.ts`); nothing here runs a tool or calls
 * the AI.
 */
export function createProposalsService(deps: {
  tx: TxRunner;
  repo: ProposalApiRepo;
  registry: Pick<ToolRegistry, "get">;
  outbox: Pick<Outbox, "enqueue">;
  lookups?: PriceContextPort;
}): ProposalsService {
  const { tx, repo, registry, outbox, lookups } = deps;
  /** Phase 145: adds the product name and the price now to price change proposals, by id, in the same shop transaction. Everything else is returned as it is. */
  const enrich = async (
    q: Parameters<ProposalApiRepo["list"]>[0],
    shopId: string,
    items: ProposalItem[],
  ): Promise<ProposalItem[]> => {
    if (!lookups) return items;
    const ids = [...new Set(items.map(priceVariantIdOf).filter((v): v is string => v !== null))];
    if (ids.length === 0) return items;
    const found = await lookups.priceContext(q, shopId, ids);
    return items.map((i) =>
      priceVariantIdOf(i) === null ? i : { ...i, price_change: priceChangeOf(i, found) },
    );
  };
  const run = <T>(
    userId: string,
    shop: { id: string },
    fn: (q: Parameters<ProposalApiRepo["list"]>[0]) => Promise<T>,
  ): Promise<T> =>
    tx.inShopTx(userId, shop.id, fn).catch((err: unknown) => {
      throw mapProposalDbError(err);
    });

  return {
    list: (userId, shop, status) =>
      run(userId, shop, async (q) => ({
        items: await enrich(q, shop.id, (await repo.list(q, shop.id, status)).map(toProposalItem)),
      })),

    get: (userId, shop, id) =>
      run(userId, shop, async (q) => {
        const r = await repo.get(q, shop.id, id);
        if (!r) throw notFound();
        return (await enrich(q, shop.id, [toProposalItem(r)]))[0] as ProposalItem;
      }),

    decide: (userId, shop, id, decision, requestId) =>
      run(userId, shop, async (q) => {
        const before = await repo.get(q, shop.id, id, true);
        if (!before) throw notFound();
        if (before.status !== "proposed")
          throw new HttpError(
            409,
            "proposal_not_waiting",
            "This proposal is no longer waiting for a decision",
          );
        if (before.expired)
          throw new HttpError(409, "proposal_expired", "This proposal has expired");
        if (decision === "approve") {
          const tool = registry.get(before.tool_key);
          if (!tool || tool.riskClass !== "sensitive")
            throw new HttpError(
              409,
              "proposal_tool_unavailable",
              "The action of this proposal is no longer available",
            );
          if (!shop.permissions.includes(tool.requiredPermission))
            throw new HttpError(
              403,
              "forbidden",
              "You may not do what this proposal asks, so you may not approve it",
            );
        }
        const after = await repo.decide(q, shop.id, id, TARGET[decision], userId);
        if (!after)
          throw new HttpError(
            409,
            "proposal_not_waiting",
            "This proposal is no longer waiting for a decision",
          );
        await writeAudit(q, {
          shopId: shop.id,
          actor: { type: "user", id: userId },
          action: `ai.proposal.${decision}`,
          entityType: "ai_action_proposal",
          entityId: id,
          before: { status: before.status },
          after: { status: after.status, tool_key: after.tool_key },
          ...(requestId ? { requestId } : {}),
        });
        // Phase 33C-3b-1: an approval asks the worker to run it, in this same transaction (the event exists if and only if the approval does).
        if (decision === "approve") await outbox.enqueue(q, proposalApprovedEvent(shop.id, id));
        return (await enrich(q, shop.id, [toProposalItem(after)]))[0] as ProposalItem;
      }),
  };
}
