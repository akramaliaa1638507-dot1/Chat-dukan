import { writeAudit } from "../audit/audit-log.js";
import type { Queryable, TxRunner } from "../db/pool.js";
import type { CourierAdapter, CourierCredentials, QuoteRequest } from "../couriers/adapter.js";
import type { CourierRegistry } from "../couriers/registry.js";
import { HttpError } from "../problem.js";
import { requestFingerprint, priceFromCard, selectRateCard } from "./pricing.js";
import { checkQuoteUsable } from "./recovery.js";
import type { CourierContext, LogisticsContext, LogisticsRepo, QuoteRow } from "./repo.js";
import { blendReliability, selectProvider } from "./selection.js";
import { DEFAULT_POLICY } from "./types.js";
import type {
  CandidateInput,
  DeliveryRequest,
  PolicyRow,
  PricedQuote,
  RejectReason,
  SelectionReason,
} from "./types.js";

/** Who asks. A person (API), the system (worker retry) or an AI agent (the exception agent, later). All three are recorded. */
export type LogisticsActor =
  { type: "user"; userId: string } | { type: "system" } | { type: "ai"; agentRunId?: string };

export interface LogisticsShop {
  id: string;
  currency: string;
}

export interface ComparisonOptions {
  /** After a failed booking: skip these providers and record the choice as an alternative. */
  exclude?: readonly string[];
  afterFailure?: boolean;
  previousSelectionId?: string;
}

export interface CandidateSummary {
  courierKey: string;
  feeMinor: number | null;
  etaMinMinutes: number | null;
  etaMaxMinutes: number | null;
  source: PricedQuote["source"] | null;
  totalScore: number | null;
  rejected: RejectReason | null;
  note?: string;
}

export interface ComparisonResult {
  selectionId: string;
  fingerprint: string;
  reason: SelectionReason;
  chosen: {
    courierKey: string;
    quoteId: string;
    feeMinor: number;
    currency: string;
    etaMinMinutes: number;
    etaMaxMinutes: number;
    expiresAt: string;
  } | null;
  requiresApproval: boolean;
  requiresConfirmation: boolean;
  candidates: CandidateSummary[];
}

export interface LogisticsService {
  compare(
    actor: LogisticsActor,
    shop: LogisticsShop,
    req: DeliveryRequest,
    options?: ComparisonOptions,
  ): Promise<ComparisonResult>;
  /** A quote that may be used to book now. Marks an expired one as expired and refuses used, superseded and expired quotes. */
  getUsableQuote(actor: LogisticsActor, shop: LogisticsShop, quoteId: string): Promise<QuoteRow>;
  getPolicy(userId: string, shop: LogisticsShop): Promise<PolicyRow & { currency: string }>;
  updatePolicy(
    userId: string,
    shop: LogisticsShop,
    patch: Partial<PolicyRow>,
    requestId?: string,
  ): Promise<PolicyRow & { currency: string }>;
}

export interface LogisticsDeps {
  tx: TxRunner;
  repo: LogisticsRepo;
  adapters: CourierRegistry;
  /** Decrypts the shop's credentials for one courier, for one call. Not wired until the first adapter exists. */
  credentials?: (shopId: string, integrationAccountId: string) => Promise<CourierCredentials>;
  now?: () => Date;
}

const bad = (path: string, message: string): never => {
  throw new HttpError(422, "validation_error", "Validation failed", undefined, {}, [
    { path, message },
  ]);
};

export function validateRequest(req: DeliveryRequest, shop: LogisticsShop): void {
  if (!(req.weightKg > 0) || req.weightKg > 1000)
    bad("weight_kg", "must be above 0 and at most 1000");
  if (!Number.isInteger(req.codAmountMinor) || req.codAmountMinor < 0)
    bad("cod_amount_minor", "must be a whole amount, 0 or more");
  if (!Number.isInteger(req.orderValueMinor) || req.orderValueMinor < 1)
    bad("order_value_minor", "must be a whole amount above 0");
  if (req.currency.toUpperCase() !== shop.currency.toUpperCase())
    bad("currency", "must be the currency of the shop");
  if (req.country.length !== 2) bad("country", "must be a two letter country code");
}

/** Weights must add up to 100 and the preferred courier is only a preference, never a hidden rule. */
export function validatePolicy(p: PolicyRow): void {
  if (p.weight_price + p.weight_eta + p.weight_reliability !== 100)
    bad("weight_price", "price, ETA and reliability weights must add up to 100");
}

function inActorTx<T>(
  tx: TxRunner,
  actor: LogisticsActor,
  shopId: string,
  fn: (q: Queryable) => Promise<T>,
): Promise<T> {
  if (actor.type === "user") return tx.inShopTx(actor.userId, shopId, fn);
  if (actor.type === "ai") return tx.inAgentTx(shopId, fn);
  return tx.inJobTx(shopId, fn);
}

/** Never lets a slow provider hold the comparison: the call is abandoned after the provider's own timeout. */
async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("provider timeout")), ms);
  });
  try {
    return await Promise.race([p, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createLogisticsService(deps: LogisticsDeps): LogisticsService {
  const { tx, repo, adapters } = deps;
  const now = deps.now ?? (() => new Date());

  /** Price from the provider when it can quote and answers in time, else from the rate card (never both). */
  async function priceFor(
    shopId: string,
    c: CourierContext,
    ctx: LogisticsContext,
    req: DeliveryRequest,
  ): Promise<{ quote: PricedQuote | null; note?: string }> {
    const card = selectRateCard(ctx.cards, c.courierKey, req, now());
    const fromCard = card ? priceFromCard(card, req) : null;
    const adapter: CourierAdapter | undefined = c.adapterKey
      ? adapters.get(c.adapterKey)
      : undefined;
    if (!adapter || !adapter.capabilities.has("quote") || !adapter.quote)
      return { quote: fromCard };
    try {
      const creds =
        c.integrationAccountId && deps.credentials
          ? await deps.credentials(shopId, c.integrationAccountId)
          : {};
      const qr: QuoteRequest = {
        country: req.country.toUpperCase(),
        city: req.city,
        ...(req.area ? { area: req.area } : {}),
        pickup_city: req.pickupCity,
        weight_kg: req.weightKg,
        cod_amount_minor: req.codAmountMinor,
        currency: req.currency.toUpperCase(),
        service_level: req.serviceLevel,
      };
      const r = await withTimeout(adapter.quote(qr, creds), c.requestTimeoutMs);
      if (
        r.currency.toUpperCase() !== req.currency.toUpperCase() ||
        !Number.isSafeInteger(r.fee_minor) ||
        r.fee_minor < 0
      ) {
        return { quote: fromCard, note: "provider_quote_invalid" };
      }
      const eta = r.eta_minutes ?? card?.eta_max_minutes ?? 1440;
      return {
        quote: {
          feeMinor: r.fee_minor,
          etaMinMinutes: Math.min(card?.eta_min_minutes ?? eta, eta),
          etaMaxMinutes: eta,
          source: "provider_api",
        },
      };
    } catch {
      return { quote: fromCard, note: "provider_quote_failed" };
    }
  }

  return {
    async compare(actor, shop, req, options = {}) {
      validateRequest(req, shop);
      const fingerprint = requestFingerprint(req);

      // 1. Read the shop's data. No provider call happens inside a database transaction.
      const ctx = await inActorTx(tx, actor, shop.id, (q) =>
        repo.loadContext(q, shop.id, {
          country: req.country,
          city: req.city,
          currency: req.currency,
          serviceLevel: req.serviceLevel,
        }),
      );

      // 2. Build the candidates (provider quotes outside any transaction, in parallel, each with its own timeout).
      const notes = new Map<string, string>();
      const candidates: CandidateInput[] = await Promise.all(
        ctx.couriers.map(async (c) => {
          const rows = ctx.serviceability.filter((s) => s.courier_key === c.courierKey);
          const row = rows.find((s) => s.city !== null) ?? rows[0];
          const priced = await priceFor(shop.id, c, ctx, req);
          if (priced.note) notes.set(c.courierKey, priced.note);
          const rel = ctx.reliability.find((r) => r.courier_key === c.courierKey);
          return {
            courierKey: c.courierKey,
            priority: c.priority,
            serviceable: row !== undefined,
            codSupported: row?.cod_supported ?? false,
            maxWeightKg: row?.max_weight_kg ?? null,
            quote: priced.quote,
            reliabilityBp: blendReliability(
              c.defaultReliabilityBp,
              rel?.on_time_bp ?? null,
              (rel?.delivered_count ?? 0) + (rel?.failed_count ?? 0),
            ),
          };
        }),
      );

      // 3. Decide with fixed rules.
      const result = selectProvider(candidates, req, ctx.policy, {
        spentTodayMinor: ctx.spentTodayMinor,
        ...(options.exclude ? { exclude: options.exclude } : {}),
        ...(options.afterFailure ? { afterFailure: true } : {}),
      });

      const summaries: CandidateSummary[] = candidates.map((c) => {
        const scored = result.ranked.find((r) => r.courierKey === c.courierKey);
        const rej = result.rejected.find((r) => r.courierKey === c.courierKey);
        const note = notes.get(c.courierKey);
        return {
          courierKey: c.courierKey,
          feeMinor: c.quote?.feeMinor ?? null,
          etaMinMinutes: c.quote?.etaMinMinutes ?? null,
          etaMaxMinutes: c.quote?.etaMaxMinutes ?? null,
          source: c.quote?.source ?? null,
          totalScore: scored?.totalScore ?? null,
          rejected: rej?.reason ?? null,
          ...(note ? { note } : {}),
        };
      });

      // 4. Store quotes (only for providers that were eligible) and the selection record, in one transaction.
      const createdAt = now();
      const ttl = new Map(ctx.couriers.map((c) => [c.courierKey, c.quoteTtlSeconds]));
      const stored = await inActorTx(tx, actor, shop.id, (q) =>
        repo.persist(q, shop.id, {
          fingerprint,
          request: {
            country: req.country.toUpperCase(),
            city: req.city,
            area: req.area ?? null,
            pickup_city: req.pickupCity,
            weight_band_kg: Math.ceil(req.weightKg * 2) / 2,
            cod: req.codAmountMinor > 0,
            service_level: req.serviceLevel,
          },
          quotes: result.ranked.map((r) => ({
            courierKey: r.courierKey,
            quote: r.quote,
            currency: req.currency.toUpperCase(),
            expiresAt: new Date(createdAt.getTime() + (ttl.get(r.courierKey) ?? 600) * 1000),
          })),
          selection: {
            candidates: summaries,
            chosenCourierKey: result.chosen?.courierKey ?? null,
            reason: result.reason,
            policySnapshot: { ...ctx.policy },
            previousSelectionId: options.previousSelectionId ?? null,
            createdByType: actor.type,
            createdBy: actor.type === "user" ? actor.userId : null,
          },
        }),
      );

      const chosen = result.chosen;
      return {
        selectionId: stored.selectionId,
        fingerprint,
        reason: result.reason,
        chosen: chosen
          ? {
              courierKey: chosen.courierKey,
              quoteId: stored.quoteIds[chosen.courierKey] as string,
              feeMinor: chosen.quote.feeMinor,
              currency: req.currency.toUpperCase(),
              etaMinMinutes: chosen.quote.etaMinMinutes,
              etaMaxMinutes: chosen.quote.etaMaxMinutes,
              expiresAt: new Date(
                createdAt.getTime() + (ttl.get(chosen.courierKey) ?? 600) * 1000,
              ).toISOString(),
            }
          : null,
        requiresApproval: result.requiresApproval,
        requiresConfirmation: result.requiresConfirmation,
        candidates: summaries,
      };
    },

    async getUsableQuote(actor, shop, quoteId) {
      return inActorTx(tx, actor, shop.id, async (q) => {
        const quote = await repo.getQuote(q, shop.id, quoteId);
        if (!quote) throw new HttpError(404, "quote_not_found", "Quote not found");
        const state = checkQuoteUsable(
          { status: quote.status, expiresAt: new Date(quote.expires_at) },
          now(),
        );
        if (state === "expired") {
          await repo.expireQuote(q, shop.id, quoteId);
          throw new HttpError(409, "quote_expired", "This quote expired, ask for a new one");
        }
        if (state === "used") throw new HttpError(409, "quote_used", "This quote was already used");
        if (state === "superseded")
          throw new HttpError(409, "quote_superseded", "A newer quote exists, use that one");
        return quote;
      });
    },

    getPolicy: (userId, shop) =>
      tx.inShopTx(userId, shop.id, async (q) => ({
        ...((await repo.getPolicy(q, shop.id)) ?? DEFAULT_POLICY),
        currency: shop.currency,
      })),

    async updatePolicy(userId, shop, patch, requestId) {
      return tx.inShopTx(userId, shop.id, async (q) => {
        const current = (await repo.getPolicy(q, shop.id)) ?? DEFAULT_POLICY;
        const next: PolicyRow = { ...current, ...patch };
        validatePolicy(next);
        let saved: PolicyRow;
        try {
          saved = await repo.upsertPolicy(q, shop.id, userId, next);
        } catch (err) {
          if (
            typeof err === "object" &&
            err !== null &&
            (err as { code?: string }).code === "23503"
          )
            bad("preferred_courier_key", "unknown courier");
          throw err;
        }
        const changed = Object.keys(patch) as (keyof PolicyRow)[];
        await writeAudit(q, {
          shopId: shop.id,
          actor: { type: "user", id: userId },
          action: "delivery_policy.update",
          entityType: "delivery_policy",
          entityId: shop.id,
          before: Object.fromEntries(changed.map((k) => [k, current[k]])),
          after: Object.fromEntries(changed.map((k) => [k, saved[k]])),
          ...(requestId ? { requestId } : {}),
        });
        return { ...saved, currency: shop.currency };
      });
    },
  };
}
