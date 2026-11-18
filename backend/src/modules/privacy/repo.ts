import { consentEntrySchema, dataRequestSchema } from "@chatdukan/shared";
import type { ConsentEntry, DataRequest, RetentionSettings } from "@chatdukan/shared";
import type { Queryable } from "../../db/pool.js";

/** Raised when the customer already has an open request of the same kind (unique index data_requests_open_key). */
export class RequestInProgressError extends Error {
  constructor() {
    super("a request for this customer is already open");
    this.name = "RequestInProgressError";
  }
}

export type RequestStatus = DataRequest["status"];

/**
 * Storage for the privacy tables. Every function runs on the Queryable of an open shop transaction (row level
 * security on). The interface exists so the service can be tested without a database.
 */
export interface PrivacyRepo {
  getSettings(q: Queryable, shopId: string): Promise<RetentionSettings | null>;
  upsertSettings(q: Queryable, shopId: string, userId: string, s: RetentionSettings): Promise<void>;
  insertConsent(
    q: Queryable,
    e: {
      shopId: string;
      customerId: string;
      purpose: string;
      granted: boolean;
      channel: string | null;
      textVersion: string;
      recordedBy: string;
    },
  ): Promise<ConsentEntry>;
  listConsents(
    q: Queryable,
    shopId: string,
    o: { customerId: string | null; limit: number; before: string | null },
  ): Promise<ConsentEntry[]>;
  insertRequest(
    q: Queryable,
    r: { shopId: string; type: DataRequest["type"]; customerId: string; requestedBy: string },
  ): Promise<DataRequest>;
  setRequestStatus(
    q: Queryable,
    shopId: string,
    id: string,
    status: RequestStatus,
    extra?: { failureCode?: string; result?: Record<string, unknown> },
  ): Promise<DataRequest>;
  getRequest(q: Queryable, shopId: string, id: string): Promise<DataRequest | null>;
  listRequests(
    q: Queryable,
    shopId: string,
    o: { limit: number; before: string | null },
  ): Promise<DataRequest[]>;
}

const iso = (v: unknown): unknown => (v instanceof Date ? v.toISOString() : v);

function toRequest(row: Record<string, unknown>): DataRequest {
  return dataRequestSchema.parse({
    ...row,
    requested_at: iso(row["requested_at"]),
    started_at: iso(row["started_at"]),
    completed_at: iso(row["completed_at"]),
  });
}

const REQUEST_COLUMNS =
  "id, type, customer_id, status, requested_by, requested_at, started_at, completed_at, failure_code, result";

export const pgPrivacyRepo: PrivacyRepo = {
  async getSettings(q, shopId) {
    const { rows } = await q.query<RetentionSettings>(
      "select retention_chat_days, retention_media_days, ai_memory_days from public.shop_privacy_settings where shop_id = $1",
      [shopId],
    );
    return rows[0] ?? null;
  },

  async upsertSettings(q, shopId, userId, s) {
    await q.query(
      `insert into public.shop_privacy_settings (shop_id, retention_chat_days, retention_media_days, ai_memory_days, updated_by)
       values ($1, $2, $3, $4, $5)
       on conflict (shop_id) do update set
         retention_chat_days = excluded.retention_chat_days,
         retention_media_days = excluded.retention_media_days,
         ai_memory_days = excluded.ai_memory_days,
         updated_by = excluded.updated_by`,
      [shopId, s.retention_chat_days, s.retention_media_days, s.ai_memory_days, userId],
    );
  },

  async insertConsent(q, e) {
    const { rows } = await q.query(
      `insert into public.consent_records (shop_id, subject_type, customer_id, purpose, granted, channel, text_version, source, recorded_by)
       values ($1, 'customer', $2, $3, $4, $5, $6, 'merchant_recorded', $7)
       returning id::text as id, subject_type, customer_id, user_id, purpose, granted, channel, text_version, source, created_at`,
      [e.shopId, e.customerId, e.purpose, e.granted, e.channel, e.textVersion, e.recordedBy],
    );
    return consentEntrySchema.parse({ ...rows[0], created_at: iso(rows[0]?.["created_at"]) });
  },

  async listConsents(q, shopId, o) {
    const { rows } = await q.query(
      `select id::text as id, subject_type, customer_id, user_id, purpose, granted, channel, text_version, source, created_at
       from public.consent_records
       where shop_id = $1 and ($2::uuid is null or customer_id = $2) and ($3::bigint is null or id < $3::bigint)
       order by id desc
       limit $4`,
      [shopId, o.customerId, o.before, o.limit],
    );
    return rows.map((r) => consentEntrySchema.parse({ ...r, created_at: iso(r["created_at"]) }));
  },

  async insertRequest(q, r) {
    try {
      const { rows } = await q.query(
        `insert into public.data_requests (shop_id, type, customer_id, requested_by) values ($1, $2, $3, $4) returning ${REQUEST_COLUMNS}`,
        [r.shopId, r.type, r.customerId, r.requestedBy],
      );
      return toRequest(rows[0] as Record<string, unknown>);
    } catch (err) {
      if (typeof err === "object" && err !== null && (err as { code?: string }).code === "23505")
        throw new RequestInProgressError();
      throw err;
    }
  },

  async setRequestStatus(q, shopId, id, status, extra) {
    const { rows } = await q.query(
      `update public.data_requests
         set status = $3, failure_code = coalesce($4, failure_code), result = coalesce($5::jsonb, result)
       where id = $1 and shop_id = $2
       returning ${REQUEST_COLUMNS}`,
      [
        id,
        shopId,
        status,
        extra?.failureCode ?? null,
        extra?.result ? JSON.stringify(extra.result) : null,
      ],
    );
    if (!rows[0]) throw new Error("data request not found");
    return toRequest(rows[0]);
  },

  async getRequest(q, shopId, id) {
    const { rows } = await q.query(
      `select ${REQUEST_COLUMNS} from public.data_requests where id = $1 and shop_id = $2`,
      [id, shopId],
    );
    return rows[0] ? toRequest(rows[0]) : null;
  },

  async listRequests(q, shopId, o) {
    const { rows } = await q.query(
      `select ${REQUEST_COLUMNS} from public.data_requests
       where shop_id = $1 and ($2::timestamptz is null or requested_at < $2::timestamptz)
       order by requested_at desc, id desc
       limit $3`,
      [shopId, o.before, o.limit],
    );
    return rows.map(toRequest);
  },
};
