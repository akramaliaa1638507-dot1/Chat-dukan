import type { Queryable } from "../db/pool.js";
import { DEFAULT_POLICY } from "./types.js";
import type { PolicyRow, PricedQuote, RateCardRow, SelectionReason } from "./types.js";

export interface CourierContext {
  courierKey: string;
  priority: number;
  adapterKey: string | null;
  capabilities: Record<string, unknown>;
  integrationAccountId: string | null;
  quoteTtlSeconds: number;
  requestTimeoutMs: number;
  defaultReliabilityBp: number;
  supportsBookingLookup: boolean;
  supportsIdempotencyKey: boolean;
}

export interface ServiceabilityRow {
  courier_key: string;
  city: string | null;
  cod_supported: boolean;
  max_weight_kg: number | null;
}

export interface ReliabilityRow {
  courier_key: string;
  delivered_count: number;
  failed_count: number;
  on_time_bp: number | null;
}

export interface LogisticsContext {
  policy: PolicyRow;
  /** Couriers the shop switched on that we released, with a connection that is not in error. */
  couriers: CourierContext[];
  serviceability: ServiceabilityRow[];
  cards: RateCardRow[];
  reliability: ReliabilityRow[];
  /** Fees of quotes used today (UTC day), the money already committed to bookings. */
  spentTodayMinor: number;
}

export interface QuoteRow {
  id: string;
  courier_key: string;
  fingerprint: string;
  fee_minor: number;
  currency: string;
  eta_min_minutes: number;
  eta_max_minutes: number;
  source: PricedQuote["source"];
  expires_at: string;
  status: "valid" | "used" | "expired" | "superseded";
}

export interface NewQuote {
  courierKey: string;
  quote: PricedQuote;
  currency: string;
  expiresAt: Date;
}

export interface PersistInput {
  fingerprint: string;
  request: Record<string, unknown>;
  quotes: NewQuote[];
  selection: {
    candidates: unknown[];
    chosenCourierKey: string | null;
    reason: SelectionReason;
    policySnapshot: Record<string, unknown>;
    previousSelectionId: string | null;
    createdByType: "user" | "ai" | "system";
    createdBy: string | null;
  };
}

/** Storage for the logistics rules of ONE shop. Every function runs on the Queryable of an open transaction (RLS on). */
export interface LogisticsRepo {
  loadContext(
    q: Queryable,
    shopId: string,
    req: { country: string; city: string; currency: string; serviceLevel: string },
  ): Promise<LogisticsContext>;
  /** Supersedes older valid quotes of the same request, stores the new ones and the selection record. Returns their ids. */
  persist(
    q: Queryable,
    shopId: string,
    input: PersistInput,
  ): Promise<{ quoteIds: Record<string, string>; selectionId: string }>;
  getQuote(q: Queryable, shopId: string, quoteId: string): Promise<QuoteRow | null>;
  expireQuote(q: Queryable, shopId: string, quoteId: string): Promise<void>;
  getPolicy(q: Queryable, shopId: string): Promise<PolicyRow | null>;
  upsertPolicy(q: Queryable, shopId: string, userId: string, policy: PolicyRow): Promise<PolicyRow>;
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const num = (v: unknown): number => Number(v);
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

const POLICY_COLS =
  "weight_price, weight_eta, weight_reliability, preferred_courier_key, max_delivery_fee_minor, max_fee_bp_of_order, daily_spend_limit_minor, approval_above_fee_minor, auto_dispatch, allow_alternative_provider, max_booking_attempts, cod_allowed";

function toPolicy(r: Record<string, unknown>): PolicyRow {
  return {
    weight_price: num(r["weight_price"]),
    weight_eta: num(r["weight_eta"]),
    weight_reliability: num(r["weight_reliability"]),
    preferred_courier_key: (r["preferred_courier_key"] as string | null) ?? null,
    max_delivery_fee_minor: numOrNull(r["max_delivery_fee_minor"]),
    max_fee_bp_of_order: numOrNull(r["max_fee_bp_of_order"]),
    daily_spend_limit_minor: numOrNull(r["daily_spend_limit_minor"]),
    approval_above_fee_minor: numOrNull(r["approval_above_fee_minor"]),
    auto_dispatch: Boolean(r["auto_dispatch"]),
    allow_alternative_provider: Boolean(r["allow_alternative_provider"]),
    max_booking_attempts: num(r["max_booking_attempts"]),
    cod_allowed: Boolean(r["cod_allowed"]),
  };
}

const CARD_COLS =
  "courier_key, country_code, service_level, weight_from_kg, weight_to_kg, currency, base_fee_minor, per_kg_fee_minor, cod_fee_minor, cod_fee_bp, eta_min_minutes, eta_max_minutes, valid_from, valid_to, active";

function toCard(source: RateCardRow["source"], r: Record<string, unknown>): RateCardRow {
  return {
    source,
    courier_key: String(r["courier_key"]),
    country_code: String(r["country_code"]),
    service_level: String(r["service_level"]),
    weight_from_kg: num(r["weight_from_kg"]),
    weight_to_kg: numOrNull(r["weight_to_kg"]),
    currency: String(r["currency"]),
    base_fee_minor: num(r["base_fee_minor"]),
    per_kg_fee_minor: num(r["per_kg_fee_minor"]),
    cod_fee_minor: num(r["cod_fee_minor"]),
    cod_fee_bp: num(r["cod_fee_bp"]),
    eta_min_minutes: num(r["eta_min_minutes"]),
    eta_max_minutes: num(r["eta_max_minutes"]),
    valid_from: iso(r["valid_from"]),
    valid_to: r["valid_to"] === null ? null : iso(r["valid_to"]),
    active: Boolean(r["active"]),
  };
}

export const pgLogisticsRepo: LogisticsRepo = {
  async loadContext(q, shopId, req) {
    const policyRows = await q.query<Record<string, unknown>>(
      `select ${POLICY_COLS} from public.shop_delivery_policies where shop_id = $1`,
      [shopId],
    );
    const policy = policyRows.rows[0] ? toPolicy(policyRows.rows[0]) : DEFAULT_POLICY;

    const courierRows = await q.query<Record<string, unknown>>(
      `select s.courier_key, s.priority, s.integration_account_id, c.adapter_key, c.capabilities,
              p.quote_ttl_seconds, p.request_timeout_ms, p.default_reliability_bp, p.supports_booking_lookup, p.supports_idempotency_key
         from public.shop_courier_settings s
         join public.couriers c on c.key = s.courier_key and c.status = 'available'
         join public.courier_provider_settings p on p.courier_key = c.key
        where s.shop_id = $1 and s.enabled and s.connection_status <> 'error'
        order by s.priority, s.courier_key`,
      [shopId],
    );
    const couriers: CourierContext[] = courierRows.rows.map((r) => ({
      courierKey: String(r["courier_key"]),
      priority: num(r["priority"]),
      adapterKey: (r["adapter_key"] as string | null) ?? null,
      capabilities: (r["capabilities"] as Record<string, unknown>) ?? {},
      integrationAccountId: (r["integration_account_id"] as string | null) ?? null,
      quoteTtlSeconds: num(r["quote_ttl_seconds"]),
      requestTimeoutMs: num(r["request_timeout_ms"]),
      defaultReliabilityBp: num(r["default_reliability_bp"]),
      supportsBookingLookup: Boolean(r["supports_booking_lookup"]),
      supportsIdempotencyKey: Boolean(r["supports_idempotency_key"]),
    }));
    const keys = couriers.map((c) => c.courierKey);
    if (keys.length === 0)
      return {
        policy,
        couriers,
        serviceability: [],
        cards: [],
        reliability: [],
        spentTodayMinor: 0,
      };

    const service = await q.query<Record<string, unknown>>(
      `select courier_key, city, cod_supported, max_weight_kg from public.courier_serviceability
        where active and country_code = $1 and service_level = $2 and courier_key = any($3) and (city is null or city = $4)`,
      [req.country.toUpperCase(), req.serviceLevel, keys, req.city],
    );
    const platformCards = await q.query<Record<string, unknown>>(
      `select ${CARD_COLS} from public.courier_rate_cards
        where active and country_code = $1 and service_level = $2 and currency = $3 and courier_key = any($4)`,
      [req.country.toUpperCase(), req.serviceLevel, req.currency.toUpperCase(), keys],
    );
    const shopCards = await q.query<Record<string, unknown>>(
      `select ${CARD_COLS} from public.shop_courier_rates
        where shop_id = $1 and active and country_code = $2 and service_level = $3 and currency = $4 and courier_key = any($5)`,
      [shopId, req.country.toUpperCase(), req.serviceLevel, req.currency.toUpperCase(), keys],
    );
    const reliability = await q.query<Record<string, unknown>>(
      `select courier_key, delivered_count, failed_count, on_time_bp from public.shop_courier_reliability
        where shop_id = $1 and window_days = 90 and courier_key = any($2)`,
      [shopId, keys],
    );
    const spent = await q.query<{ total: string }>(
      `select coalesce(sum(fee_minor), 0) as total from public.delivery_quotes
        where shop_id = $1 and status = 'used' and used_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'`,
      [shopId],
    );
    return {
      policy,
      couriers,
      serviceability: service.rows.map((r) => ({
        courier_key: String(r["courier_key"]),
        city: (r["city"] as string | null) ?? null,
        cod_supported: Boolean(r["cod_supported"]),
        max_weight_kg: numOrNull(r["max_weight_kg"]),
      })),
      cards: [
        ...shopCards.rows.map((r) => toCard("shop_rate", r)),
        ...platformCards.rows.map((r) => toCard("rate_card", r)),
      ],
      reliability: reliability.rows.map((r) => ({
        courier_key: String(r["courier_key"]),
        delivered_count: num(r["delivered_count"]),
        failed_count: num(r["failed_count"]),
        on_time_bp: numOrNull(r["on_time_bp"]),
      })),
      spentTodayMinor: num(spent.rows[0]?.total ?? 0),
    };
  },

  async persist(q, shopId, input) {
    const quoteIds: Record<string, string> = {};
    for (const nq of input.quotes) {
      await q.query(
        "update public.delivery_quotes set status = 'superseded' where shop_id = $1 and courier_key = $2 and fingerprint = $3 and status = 'valid'",
        [shopId, nq.courierKey, input.fingerprint],
      );
      const { rows } = await q.query<{ id: string }>(
        `insert into public.delivery_quotes
           (shop_id, courier_key, fingerprint, request, fee_minor, currency, eta_min_minutes, eta_max_minutes, source, provider_quote_ref, expires_at)
         values ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11) returning id`,
        [
          shopId,
          nq.courierKey,
          input.fingerprint,
          JSON.stringify(input.request),
          nq.quote.feeMinor,
          nq.currency,
          nq.quote.etaMinMinutes,
          nq.quote.etaMaxMinutes,
          nq.quote.source,
          nq.quote.providerQuoteRef ?? null,
          nq.expiresAt.toISOString(),
        ],
      );
      quoteIds[nq.courierKey] = (rows[0] as { id: string }).id;
    }
    const s = input.selection;
    const chosenQuote = s.chosenCourierKey ? (quoteIds[s.chosenCourierKey] ?? null) : null;
    const { rows } = await q.query<{ id: string }>(
      `insert into public.courier_selections
         (shop_id, fingerprint, candidates, chosen_courier_key, chosen_quote_id, reason, policy_snapshot, previous_selection_id, created_by_type, created_by)
       values ($1, $2, $3::jsonb, $4, $5, $6, $7::jsonb, $8, $9, $10) returning id`,
      [
        shopId,
        input.fingerprint,
        JSON.stringify(s.candidates),
        s.chosenCourierKey,
        chosenQuote,
        s.reason,
        JSON.stringify(s.policySnapshot),
        s.previousSelectionId,
        s.createdByType,
        s.createdBy,
      ],
    );
    return { quoteIds, selectionId: (rows[0] as { id: string }).id };
  },

  async getQuote(q, shopId, quoteId) {
    const { rows } = await q.query<Record<string, unknown>>(
      `select id, courier_key, fingerprint, fee_minor, currency, eta_min_minutes, eta_max_minutes, source, expires_at, status
         from public.delivery_quotes where shop_id = $1 and id = $2`,
      [shopId, quoteId],
    );
    const r = rows[0];
    return r
      ? {
          id: String(r["id"]),
          courier_key: String(r["courier_key"]),
          fingerprint: String(r["fingerprint"]),
          fee_minor: num(r["fee_minor"]),
          currency: String(r["currency"]),
          eta_min_minutes: num(r["eta_min_minutes"]),
          eta_max_minutes: num(r["eta_max_minutes"]),
          source: r["source"] as PricedQuote["source"],
          expires_at: iso(r["expires_at"]),
          status: r["status"] as QuoteRow["status"],
        }
      : null;
  },

  async expireQuote(q, shopId, quoteId) {
    await q.query(
      "update public.delivery_quotes set status = 'expired' where shop_id = $1 and id = $2 and status = 'valid'",
      [shopId, quoteId],
    );
  },

  async getPolicy(q, shopId) {
    const { rows } = await q.query<Record<string, unknown>>(
      `select ${POLICY_COLS} from public.shop_delivery_policies where shop_id = $1`,
      [shopId],
    );
    return rows[0] ? toPolicy(rows[0]) : null;
  },

  async upsertPolicy(q, shopId, userId, p) {
    const { rows } = await q.query<Record<string, unknown>>(
      `insert into public.shop_delivery_policies
         (shop_id, weight_price, weight_eta, weight_reliability, preferred_courier_key, max_delivery_fee_minor, max_fee_bp_of_order,
          daily_spend_limit_minor, approval_above_fee_minor, auto_dispatch, allow_alternative_provider, max_booking_attempts, cod_allowed, updated_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       on conflict (shop_id) do update set
         weight_price = excluded.weight_price, weight_eta = excluded.weight_eta, weight_reliability = excluded.weight_reliability,
         preferred_courier_key = excluded.preferred_courier_key, max_delivery_fee_minor = excluded.max_delivery_fee_minor,
         max_fee_bp_of_order = excluded.max_fee_bp_of_order, daily_spend_limit_minor = excluded.daily_spend_limit_minor,
         approval_above_fee_minor = excluded.approval_above_fee_minor, auto_dispatch = excluded.auto_dispatch,
         allow_alternative_provider = excluded.allow_alternative_provider, max_booking_attempts = excluded.max_booking_attempts,
         cod_allowed = excluded.cod_allowed, updated_by = excluded.updated_by
       returning ${POLICY_COLS}`,
      [
        shopId,
        p.weight_price,
        p.weight_eta,
        p.weight_reliability,
        p.preferred_courier_key,
        p.max_delivery_fee_minor,
        p.max_fee_bp_of_order,
        p.daily_spend_limit_minor,
        p.approval_above_fee_minor,
        p.auto_dispatch,
        p.allow_alternative_provider,
        p.max_booking_attempts,
        p.cod_allowed,
        userId,
      ],
    );
    return toPolicy(rows[0] as Record<string, unknown>);
  },
};
