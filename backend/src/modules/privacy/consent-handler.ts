import type { Queryable } from "../../db/pool.js";
import type { PrivacyContext, PrivacyHandler } from "./handlers.js";

/**
 * Export only. Consent history is proof and is kept on a deletion request (data map: kept_as_proof), so there is no
 * erase step. It holds an opaque customer id and no name or contact.
 */
export const consentHandler: PrivacyHandler = {
  id: "consent",
  tables: ["public.consent_records"],
  async export(q: Queryable, ctx: PrivacyContext) {
    const { rows } = await q.query(
      `select purpose, granted, channel, text_version, source, created_at
       from public.consent_records
       where shop_id = $1 and subject_type = 'customer' and customer_id = $2
       order by id`,
      [ctx.shopId, ctx.customerId],
    );
    return rows.map((r) => ({
      ...r,
      created_at:
        r["created_at"] instanceof Date ? (r["created_at"] as Date).toISOString() : r["created_at"],
    }));
  },
};
