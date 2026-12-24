import { randomUUID } from "node:crypto";
import type {
  CreatePromptRequest,
  PromptList,
  PromptVersionDetail,
  PromptVersionSummary,
  RetirePromptRequest,
  UpdatePromptRequest,
} from "@chatdukan/shared";
import { writeAudit } from "../../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import type { Outbox } from "../../../jobs/outbox.js";
import { HttpError } from "../../../problem.js";
import { PROMPT_EVAL_EVENT } from "./eval-job.js";
import type { EvalRunRow, PromptRow, PromptsRepo } from "./repo.js";

export interface PromptsService {
  list(userId: string, shop: { id: string }): Promise<PromptList>;
  get(userId: string, shop: { id: string }, id: string): Promise<PromptVersionDetail>;
  create(
    userId: string,
    shop: { id: string },
    body: CreatePromptRequest,
    requestId?: string,
  ): Promise<PromptVersionSummary>;
  update(
    userId: string,
    shop: { id: string },
    id: string,
    body: UpdatePromptRequest,
    requestId?: string,
  ): Promise<PromptVersionSummary>;
  /** draft to evaluating, and the evaluation job is queued in the same transaction. */
  submit(
    userId: string,
    shop: { id: string },
    id: string,
    requestId?: string,
  ): Promise<PromptVersionSummary>;
  /** evaluating back to draft (for example after a failed run). */
  revise(
    userId: string,
    shop: { id: string },
    id: string,
    requestId?: string,
  ): Promise<PromptVersionSummary>;
  approve(
    userId: string,
    shop: { id: string },
    id: string,
    requestId?: string,
  ): Promise<PromptVersionSummary>;
  /** approved to active, or retired to active (a rollback). The old active version is retired by the database in the same statement. */
  activate(
    userId: string,
    shop: { id: string },
    id: string,
    requestId?: string,
  ): Promise<PromptVersionSummary>;
  retire(
    userId: string,
    shop: { id: string },
    id: string,
    body: RetirePromptRequest,
    requestId?: string,
  ): Promise<PromptVersionSummary>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailablePromptsService: PromptsService = unavailable<PromptsService>();

const iso = (d: Date | string): string => (d instanceof Date ? d.toISOString() : d);
const isoOrNull = (d: Date | string | null): string | null => (d === null ? null : iso(d));

export function toSummary(r: PromptRow): PromptVersionSummary {
  return {
    id: r.id,
    task: r.task,
    agent_kind: r.agent_kind,
    version: r.version,
    status: r.status,
    output_schema_key: r.output_schema_key,
    content_hash: r.content_hash,
    created_at: iso(r.created_at),
    approved_at: isoOrNull(r.approved_at),
    activated_at: isoOrNull(r.activated_at),
    retired_at: isoOrNull(r.retired_at),
    retired_reason: r.retired_reason,
    previous_version_id: r.previous_version_id,
  };
}
const toRun = (r: EvalRunRow) => ({
  ...r,
  created_at: iso(r.created_at),
  finished_at: isoOrNull(r.finished_at),
});

/** The database refuses illegal moves with its own codes (migration 27). They become clear answers; anything else is left to the error handler. */
export function mapPromptDbError(err: unknown): unknown {
  const code =
    typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  switch (code) {
    case "CD033":
      return new HttpError(
        409,
        "prompt_not_allowed",
        "This change is not allowed for a prompt in this state",
      );
    case "CD034":
      return new HttpError(
        409,
        "prompt_frozen",
        "The text of a prompt cannot change after it was sent to evaluation",
      );
    case "CD035":
      return new HttpError(
        409,
        "approval_refused",
        "The approval needs a passed evaluation of exactly this text and a person who may approve",
      );
    case "CD036":
      return new HttpError(409, "move_not_allowed", "The prompt cannot move to that state");
    case "23514":
      return new HttpError(
        422,
        "validation_error",
        "The prompt does not meet the rules of the database",
      );
    case "23505":
      return new HttpError(409, "conflict", "Another change happened at the same time, try again");
    default:
      return err;
  }
}

/**
 * The prompts of a shop (phase 25C). Every call is ONE shop transaction. The caller is the verified user (never read from the request).
 * Each change writes its audit row in the same transaction (docs/05 section 12 item 3): ids, states and the text HASH, never the text.
 * The rules themselves are in the database (migration 27): this layer asks for a move, gives clear errors, and adds what the database
 * cannot do: queue the evaluation job and refuse a task that has no evaluation set.
 */
export function createPromptsService(deps: {
  tx: TxRunner;
  repo: PromptsRepo;
  outbox: Pick<Outbox, "enqueue">;
  hasEvalSet: (task: string) => boolean;
}): PromptsService {
  const { tx, repo, outbox } = deps;
  const notFound = () => new HttpError(404, "prompt_not_found", "Prompt not found");

  async function mine(q: Queryable, shopId: string, id: string): Promise<PromptRow> {
    const row = await repo.get(q, shopId, id);
    if (!row) throw notFound();
    return row;
  }

  /** One move: run it, map database errors, write the audit row. `ask` does the SQL and returns the row (null = not found). */
  function move(
    userId: string,
    shop: { id: string },
    id: string,
    action: string,
    requestId: string | undefined,
    step: (q: Queryable, before: PromptRow) => Promise<PromptRow | null>,
  ): Promise<PromptVersionSummary> {
    return tx
      .inShopTx(userId, shop.id, async (q) => {
        const before = await mine(q, shop.id, id);
        const after = await step(q, before);
        if (!after) throw notFound();
        await writeAudit(q, {
          shopId: shop.id,
          actor: { type: "user", id: userId },
          action,
          entityType: "prompt_version",
          entityId: id,
          before: {
            status: before.status,
            version: before.version,
            content_hash: before.content_hash,
          },
          after: { status: after.status, version: after.version, content_hash: after.content_hash },
          ...(requestId ? { requestId } : {}),
        });
        return toSummary(after);
      })
      .catch((err: unknown) => {
        throw mapPromptDbError(err);
      });
  }

  return {
    list: (userId, shop) =>
      tx.inShopTx(userId, shop.id, async (q) => ({
        prompts: (await repo.list(q, shop.id)).map(toSummary),
      })),

    get: (userId, shop, id) =>
      tx.inShopTx(userId, shop.id, async (q) => {
        const row = await mine(q, shop.id, id);
        return {
          ...toSummary(row),
          content: row.content,
          eval_runs: (await repo.evalRuns(q, shop.id, id)).map(toRun),
        };
      }),

    create: (userId, shop, body, requestId) =>
      tx
        .inShopTx(userId, shop.id, async (q) => {
          const row = await repo.create(q, shop.id, {
            task: body.task,
            agentKind: body.agent_kind,
            content: body.content,
            outputSchemaKey: body.output_schema_key,
          });
          await writeAudit(q, {
            shopId: shop.id,
            actor: { type: "user", id: userId },
            action: "prompt.create",
            entityType: "prompt_version",
            entityId: row.id,
            after: {
              status: row.status,
              version: row.version,
              task: row.task,
              agent_kind: row.agent_kind,
              content_hash: row.content_hash,
            },
            ...(requestId ? { requestId } : {}),
          });
          return toSummary(row);
        })
        .catch((err: unknown) => {
          throw mapPromptDbError(err);
        }),

    update: (userId, shop, id, body, requestId) =>
      move(userId, shop, id, "prompt.update", requestId, (q, before) => {
        if (before.status !== "draft")
          throw new HttpError(409, "prompt_frozen", "Only a draft can be edited");
        return repo.updateDraft(q, shop.id, id, {
          ...(body.content !== undefined ? { content: body.content } : {}),
          ...(body.output_schema_key !== undefined
            ? { outputSchemaKey: body.output_schema_key }
            : {}),
        });
      }),

    submit: (userId, shop, id, requestId) =>
      move(userId, shop, id, "prompt.submit", requestId, async (q, before) => {
        if (before.status !== "draft")
          throw new HttpError(409, "move_not_allowed", "Only a draft can be sent to evaluation");
        if (!deps.hasEvalSet(before.task))
          throw new HttpError(
            422,
            "no_evaluation_set",
            "This task has no evaluation set yet, so its prompts cannot be evaluated",
          );
        const after = await repo.setStatus(q, shop.id, id, "evaluating");
        // Same transaction as the state change: either both happen or neither. The state guard stops a second submit, so a random key is safe.
        await outbox.enqueue(q, {
          shopId: shop.id,
          eventType: PROMPT_EVAL_EVENT,
          idempotencyKey: `${PROMPT_EVAL_EVENT}:${id}:${randomUUID()}`,
          aggregateType: "prompt_version",
          aggregateId: id,
          threadKey: `prompt:${id}`,
          payload: { versionId: id },
        });
        return after;
      }),

    revise: (userId, shop, id, requestId) =>
      move(userId, shop, id, "prompt.revise", requestId, (q) =>
        repo.setStatus(q, shop.id, id, "draft"),
      ),

    approve: (userId, shop, id, requestId) =>
      move(userId, shop, id, "prompt.approve", requestId, async (q, before) => {
        if (before.status !== "evaluating")
          throw new HttpError(
            409,
            "move_not_allowed",
            "Only a prompt in evaluation can be approved",
          );
        const run = await repo.latestPassedRun(q, shop.id, id);
        if (!run)
          throw new HttpError(
            409,
            "no_passed_evaluation",
            "There is no passed evaluation of this exact text",
          );
        return repo.approve(q, shop.id, id, { evalRunId: run, userId });
      }),

    activate: (userId, shop, id, requestId) =>
      move(userId, shop, id, "prompt.activate", requestId, async (q, before) => {
        if (before.status !== "approved" && before.status !== "retired")
          throw new HttpError(
            409,
            "move_not_allowed",
            "Only an approved or a retired (rollback) prompt can be activated",
          );
        return repo.setStatus(q, shop.id, id, "active");
      }),

    retire: (userId, shop, id, body, requestId) =>
      move(userId, shop, id, "prompt.retire", requestId, (q) =>
        repo.retire(q, shop.id, id, body.reason),
      ),
  };
}
