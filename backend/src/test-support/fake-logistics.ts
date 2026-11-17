import type { Queryable } from "../db/pool.js";
import type { LogisticsContext, LogisticsRepo, PersistInput, QuoteRow } from "../logistics/repo.js";
import { DEFAULT_POLICY } from "../logistics/types.js";
import type { PolicyRow } from "../logistics/types.js";

/** An empty shop context (no courier switched on). Tests fill it in. */
export function emptyContext(): LogisticsContext {
  return {
    policy: { ...DEFAULT_POLICY },
    couriers: [],
    serviceability: [],
    cards: [],
    reliability: [],
    spentTodayMinor: 0,
  };
}

/** In-memory logistics storage for tests. The context a test sets is returned as is; stored rows are kept per instance. */
export class FakeLogisticsRepo implements LogisticsRepo {
  context: LogisticsContext = emptyContext();
  quotes: (QuoteRow & { shopId: string })[] = [];
  selections: {
    id: string;
    shopId: string;
    chosenCourierKey: string | null;
    reason: string;
    previousSelectionId: string | null;
    createdByType: string;
    candidates: unknown[];
  }[] = [];
  policy: PolicyRow | null = null;
  private counter = 0;

  private id(): string {
    this.counter += 1;
    return `00000000-0000-4000-8000-${String(this.counter).padStart(12, "0")}`;
  }

  loadContext(): Promise<LogisticsContext> {
    return Promise.resolve({ ...this.context, policy: this.policy ?? this.context.policy });
  }

  persist(
    _q: Queryable,
    shopId: string,
    input: PersistInput,
  ): Promise<{ quoteIds: Record<string, string>; selectionId: string }> {
    const quoteIds: Record<string, string> = {};
    for (const nq of input.quotes) {
      for (const old of this.quotes)
        if (
          old.shopId === shopId &&
          old.courier_key === nq.courierKey &&
          old.fingerprint === input.fingerprint &&
          old.status === "valid"
        )
          old.status = "superseded";
      const id = this.id();
      quoteIds[nq.courierKey] = id;
      this.quotes.push({
        id,
        shopId,
        courier_key: nq.courierKey,
        fingerprint: input.fingerprint,
        fee_minor: nq.quote.feeMinor,
        currency: nq.currency,
        eta_min_minutes: nq.quote.etaMinMinutes,
        eta_max_minutes: nq.quote.etaMaxMinutes,
        source: nq.quote.source,
        expires_at: nq.expiresAt.toISOString(),
        status: "valid",
      });
    }
    const s = input.selection;
    const selectionId = this.id();
    this.selections.push({
      id: selectionId,
      shopId,
      chosenCourierKey: s.chosenCourierKey,
      reason: s.reason,
      previousSelectionId: s.previousSelectionId,
      createdByType: s.createdByType,
      candidates: s.candidates,
    });
    return Promise.resolve({ quoteIds, selectionId });
  }

  getQuote(_q: Queryable, shopId: string, quoteId: string): Promise<QuoteRow | null> {
    const q = this.quotes.find((x) => x.shopId === shopId && x.id === quoteId);
    if (!q) return Promise.resolve(null);
    const { shopId: _s, ...rest } = q;
    return Promise.resolve({ ...rest });
  }

  expireQuote(_q: Queryable, shopId: string, quoteId: string): Promise<void> {
    const q = this.quotes.find((x) => x.shopId === shopId && x.id === quoteId);
    if (q && q.status === "valid") q.status = "expired";
    return Promise.resolve();
  }

  getPolicy(): Promise<PolicyRow | null> {
    return Promise.resolve(this.policy ? { ...this.policy } : null);
  }

  upsertPolicy(
    _q: Queryable,
    _shopId: string,
    _userId: string,
    policy: PolicyRow,
  ): Promise<PolicyRow> {
    this.policy = { ...policy };
    return Promise.resolve({ ...policy });
  }
}
