import type { PaymentMethod, PaymentStatus, VerificationLevel } from "@chatdukan/shared";
import type { Queryable } from "../../db/pool.js";

/**
 * Phase 105: the storage of payments. Every function runs on the Queryable of an open transaction (row security on) and every statement names the
 * shop. A change carries the version it expects (`where version = $n`, the trigger of migration 46 wants +1) and the status it expects, so two writers
 * cannot overwrite each other; a `null` answer means "the payment was not in that state any more". Money comes back as safe numbers.
 */
export interface PaymentRow {
  id: string;
  orderId: string;
  methodKey: PaymentMethod;
  providerKey: string | null;
  integrationAccountId: string | null;
  amountMinor: number;
  currency: string;
  status: PaymentStatus;
  verificationLevel: VerificationLevel;
  referenceClaimed: string | null;
  claimedAmountMinor: number | null;
  claimedPaidAt: string | null;
  proofMediaId: string | null;
  proofFlags: string[];
  proofReceivedAt: string | null;
  statusReason: string | null;
  refundedMinor: number;
  confirmedBy: string | null;
  confirmedAt: string | null;
  expiresAt: string | null;
  version: number;
  idempotencyKey: string;
  createdAt: string;
  /** The checkout link of a gateway payment and the provider's own id for it (phase 107). */
  paymentLinkUrl: string | null;
  externalPaymentId: string | null;
}
export interface OrderFacts {
  id: string;
  status: string;
  currency: string;
  totalMinor: number;
}
export interface NewPayment {
  orderId: string;
  methodKey: PaymentMethod;
  providerKey: string | null;
  integrationAccountId: string | null;
  amountMinor: number;
  currency: string;
  expiresAt: Date | null;
  idempotencyKey: string;
}
export interface ProofWrite {
  version: number;
  fromStatus: PaymentStatus;
  toStatus: PaymentStatus;
  level: VerificationLevel;
  reference: string | null;
  claimedAmountMinor: number | null;
  claimedPaidAt: Date | null;
  proofMediaId: string | null;
  flags: readonly string[];
  now: Date;
}
export interface LinkWrite {
  version: number;
  linkUrl: string;
  externalPaymentId: string;
  expiresAt: Date | null;
}
export interface TransitionWrite {
  version: number;
  from: PaymentStatus;
  to: PaymentStatus;
  level: VerificationLevel;
  reason: string | null;
}

export interface PaymentsRepo {
  /** The order's status, currency and total, read through the row policy of the caller. */
  order(q: Queryable, shopId: string, orderId: string): Promise<OrderFacts | null>;
  shopTimezone(q: Queryable, shopId: string): Promise<string | null>;
  findByKey(q: Queryable, shopId: string, key: string): Promise<PaymentRow | null>;
  get(q: Queryable, shopId: string, id: string, lock: boolean): Promise<PaymentRow | null>;
  listByOrder(q: Queryable, shopId: string, orderId: string): Promise<PaymentRow[]>;
  insert(q: Queryable, shopId: string, p: NewPayment): Promise<PaymentRow>;
  /** Was this transaction id quoted by ANY other payment of the shop (not only of this order)? Case does not matter. */
  referenceSeen(
    q: Queryable,
    shopId: string,
    reference: string,
    excludePaymentId: string,
  ): Promise<boolean>;
  /** The settled analysis of a stored picture of this shop (`message_media.analysis`), or null (no such picture, not stored, not analysed). */
  mediaAnalysis(q: Queryable, shopId: string, mediaId: string): Promise<unknown | null>;
  recordProof(q: Queryable, shopId: string, id: string, w: ProofWrite): Promise<PaymentRow | null>;
  /** The payment of this provider with this provider id (per shop, as migration 46 keeps the key). */
  findByExternal(
    q: Queryable,
    shopId: string,
    providerKey: string,
    externalPaymentId: string,
  ): Promise<PaymentRow | null>;
  /** Stores the link and the provider id of a payment that is still pending and has none (only while pending, the trigger agrees). */
  setLink(q: Queryable, shopId: string, id: string, w: LinkWrite): Promise<PaymentRow | null>;
  transition(
    q: Queryable,
    shopId: string,
    id: string,
    w: TransitionWrite,
  ): Promise<PaymentRow | null>;
  /** The manual payments of the customer of this conversation that still wait for a proof (pending or under review), newest first, at most 3. */
  awaitingProofForConversation(
    q: Queryable,
    shopId: string,
    conversationId: string,
  ): Promise<PaymentRow[]>;
  /** Payments whose clock ran out, oldest first, locked (`skip locked`) so two sweeps never take the same row. */
  dueForExpiry(q: Queryable, shopId: string, now: Date, limit: number): Promise<PaymentRow[]>;
}

const num = (v: string | number): number => Number(v);
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const isoOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));
interface PaymentDb {
  id: string;
  order_id: string;
  method_key: PaymentMethod;
  provider_key: string | null;
  integration_account_id: string | null;
  amount_minor: string | number;
  currency: string;
  status: PaymentStatus;
  verification_level: VerificationLevel;
  reference_claimed: string | null;
  claimed_amount_minor: string | number | null;
  claimed_paid_at: Date | string | null;
  proof_media_id: string | null;
  proof_flags: unknown;
  proof_received_at: Date | string | null;
  status_reason: string | null;
  refunded_minor: string | number;
  confirmed_by: string | null;
  confirmed_at: Date | string | null;
  expires_at: Date | string | null;
  version: number;
  idempotency_key: string;
  created_at: Date | string;
  payment_link_url: string | null;
  external_payment_id: string | null;
}
const COLS =
  "id, order_id, method_key, provider_key, integration_account_id, amount_minor, currency, status, verification_level, reference_claimed, claimed_amount_minor, claimed_paid_at, proof_media_id, proof_flags, proof_received_at, status_reason, refunded_minor, confirmed_by, confirmed_at, expires_at, version, idempotency_key, created_at, payment_link_url, external_payment_id";
const toPayment = (r: PaymentDb): PaymentRow => ({
  id: r.id,
  orderId: r.order_id,
  methodKey: r.method_key,
  providerKey: r.provider_key,
  integrationAccountId: r.integration_account_id,
  amountMinor: num(r.amount_minor),
  currency: r.currency,
  status: r.status,
  verificationLevel: r.verification_level,
  referenceClaimed: r.reference_claimed,
  claimedAmountMinor: r.claimed_amount_minor === null ? null : num(r.claimed_amount_minor),
  claimedPaidAt: isoOrNull(r.claimed_paid_at),
  proofMediaId: r.proof_media_id,
  proofFlags: Array.isArray(r.proof_flags)
    ? r.proof_flags.filter((x): x is string => typeof x === "string")
    : [],
  proofReceivedAt: isoOrNull(r.proof_received_at),
  statusReason: r.status_reason,
  refundedMinor: num(r.refunded_minor),
  confirmedBy: r.confirmed_by,
  confirmedAt: isoOrNull(r.confirmed_at),
  expiresAt: isoOrNull(r.expires_at),
  version: r.version,
  idempotencyKey: r.idempotency_key,
  createdAt: iso(r.created_at),
  paymentLinkUrl: r.payment_link_url,
  externalPaymentId: r.external_payment_id,
});

export const pgPaymentsRepo: PaymentsRepo = {
  async order(q, shopId, orderId) {
    const { rows } = await q.query<{
      id: string;
      status: string;
      currency: string;
      total_minor: string | number;
    }>(
      "select id, status, currency, total_minor from public.orders where shop_id = $1 and id = $2",
      [shopId, orderId],
    );
    const r = rows[0];
    return r
      ? { id: r.id, status: r.status, currency: r.currency, totalMinor: num(r.total_minor) }
      : null;
  },
  async shopTimezone(q, shopId) {
    const { rows } = await q.query<{ timezone: string }>(
      "select timezone from public.shops where id = $1",
      [shopId],
    );
    return rows[0]?.timezone ?? null;
  },
  async findByKey(q, shopId, key) {
    const { rows } = await q.query<PaymentDb>(
      `select ${COLS} from public.payments where shop_id = $1 and idempotency_key = $2`,
      [shopId, key],
    );
    return rows[0] ? toPayment(rows[0]) : null;
  },
  async get(q, shopId, id, lock) {
    const { rows } = await q.query<PaymentDb>(
      `select ${COLS} from public.payments where shop_id = $1 and id = $2${lock ? " for update" : ""}`,
      [shopId, id],
    );
    return rows[0] ? toPayment(rows[0]) : null;
  },
  async listByOrder(q, shopId, orderId) {
    const { rows } = await q.query<PaymentDb>(
      `select ${COLS} from public.payments where shop_id = $1 and order_id = $2 order by created_at, id`,
      [shopId, orderId],
    );
    return rows.map(toPayment);
  },
  async insert(q, shopId, p) {
    const { rows } = await q.query<PaymentDb>(
      `insert into public.payments (shop_id, order_id, method_key, provider_key, integration_account_id, amount_minor, currency, expires_at, idempotency_key)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning ${COLS}`,
      [
        shopId,
        p.orderId,
        p.methodKey,
        p.providerKey,
        p.integrationAccountId,
        p.amountMinor,
        p.currency,
        p.expiresAt,
        p.idempotencyKey,
      ],
    );
    return toPayment(rows[0] as PaymentDb);
  },
  async referenceSeen(q, shopId, reference, excludePaymentId) {
    const { rows } = await q.query<{ found: boolean }>(
      "select exists (select 1 from public.payments where shop_id = $1 and lower(reference_claimed) = lower($2) and id <> $3) as found",
      [shopId, reference, excludePaymentId],
    );
    return rows[0]?.found === true;
  },
  async mediaAnalysis(q, shopId, mediaId) {
    const { rows } = await q.query<{ analysis: unknown }>(
      "select analysis from public.message_media where shop_id = $1 and id = $2 and file_state = 'stored' and analysis is not null",
      [shopId, mediaId],
    );
    return rows[0]?.analysis ?? null;
  },
  async recordProof(q, shopId, id, w) {
    const { rows } = await q.query<PaymentDb>(
      `update public.payments
          set status = $5, verification_level = $6, reference_claimed = $7, claimed_amount_minor = $8, claimed_paid_at = $9, proof_media_id = coalesce($10, proof_media_id),
              proof_flags = $11::jsonb, proof_received_at = $12, version = version + 1
        where shop_id = $1 and id = $2 and version = $3 and status = $4
        returning ${COLS}`,
      [
        shopId,
        id,
        w.version,
        w.fromStatus,
        w.toStatus,
        w.level,
        w.reference,
        w.claimedAmountMinor,
        w.claimedPaidAt,
        w.proofMediaId,
        JSON.stringify(w.flags),
        w.now,
      ],
    );
    return rows[0] ? toPayment(rows[0]) : null;
  },
  async findByExternal(q, shopId, providerKey, externalPaymentId) {
    const { rows } = await q.query<PaymentDb>(
      `select ${COLS} from public.payments where shop_id = $1 and provider_key = $2 and external_payment_id = $3`,
      [shopId, providerKey, externalPaymentId],
    );
    return rows[0] ? toPayment(rows[0]) : null;
  },
  async setLink(q, shopId, id, w) {
    const { rows } = await q.query<PaymentDb>(
      `update public.payments set payment_link_url = $4, external_payment_id = $5, expires_at = coalesce($6, expires_at), version = version + 1
        where shop_id = $1 and id = $2 and version = $3 and status = 'pending' and payment_link_url is null
        returning ${COLS}`,
      [shopId, id, w.version, w.linkUrl, w.externalPaymentId, w.expiresAt],
    );
    return rows[0] ? toPayment(rows[0]) : null;
  },
  async transition(q, shopId, id, w) {
    const { rows } = await q.query<PaymentDb>(
      `update public.payments set status = $5, verification_level = $6, status_reason = $7, version = version + 1
        where shop_id = $1 and id = $2 and version = $3 and status = $4
        returning ${COLS}`,
      [shopId, id, w.version, w.from, w.to, w.level, w.reason],
    );
    return rows[0] ? toPayment(rows[0]) : null;
  },
  async awaitingProofForConversation(q, shopId, conversationId) {
    const cols = COLS.split(", ")
      .map((c) => `p.${c}`)
      .join(", ");
    const { rows } = await q.query<PaymentDb>(
      `select ${cols} from public.payments p
         join public.orders o on o.shop_id = p.shop_id and o.id = p.order_id
         join public.conversations c on c.shop_id = o.shop_id and c.customer_id = o.customer_id
        where p.shop_id = $1 and c.id = $2 and p.method_key = 'manual_wallet' and p.status in ('pending', 'awaiting_review')
        order by p.created_at desc, p.id limit 3`,
      [shopId, conversationId],
    );
    return rows.map(toPayment);
  },
  async dueForExpiry(q, shopId, now, limit) {
    const { rows } = await q.query<PaymentDb>(
      `select ${COLS} from public.payments
        where shop_id = $1 and expires_at is not null and expires_at <= $2 and status in ('pending', 'awaiting_review', 'authorized')
        order by expires_at, id limit $3 for update skip locked`,
      [shopId, now, limit],
    );
    return rows.map(toPayment);
  },
};
