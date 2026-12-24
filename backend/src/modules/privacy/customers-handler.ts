import type { Queryable } from "../../db/pool.js";
import type { PrivacyContext, PrivacyHandler } from "./handlers.js";

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v);

/**
 * The customer record, its addresses and its channel identities. Export gives them as they are. Erase deletes the addresses and
 * the identities and ANONYMIZES the customer row: name, number and e-mail are blanked and anonymized_at is set, the row stays so
 * that orders, consent proof and requests that point at it keep a valid link (they hold no personal data themselves).
 * Registered AFTER the conversations handler: the threads of the identities are gone first. A person who writes again after an
 * erasure has no identity any more and starts as a new customer (a decision, brief item 160).
 */
export const customersHandler: PrivacyHandler = {
  id: "customers",
  tables: ["public.customer_addresses", "public.channel_identities", "public.customers"],

  async export(q: Queryable, ctx: PrivacyContext) {
    const customer = await q.query<Record<string, unknown>>(
      "select display_name, phone_e164, email, language_code, source, anonymized_at, created_at from public.customers where shop_id = $1 and id = $2",
      [ctx.shopId, ctx.customerId],
    );
    const addresses = await q.query<Record<string, unknown>>(
      "select label, country_code, city, line1, line2, postal_code, is_default, created_at from public.customer_addresses where shop_id = $1 and customer_id = $2 order by created_at, id",
      [ctx.shopId, ctx.customerId],
    );
    const identities = await q.query<Record<string, unknown>>(
      "select channel_key, external_id, handle, created_at from public.channel_identities where shop_id = $1 and customer_id = $2 order by created_at, id",
      [ctx.shopId, ctx.customerId],
    );
    const dates = (r: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, iso(v)]));
    return {
      customer: customer.rows[0] ? dates(customer.rows[0]) : null,
      addresses: addresses.rows.map(dates),
      identities: identities.rows.map(dates),
    };
  },

  async erase(q: Queryable, ctx: PrivacyContext) {
    const addresses = await q.query(
      "delete from public.customer_addresses where shop_id = $1 and customer_id = $2",
      [ctx.shopId, ctx.customerId],
    );
    const identities = await q.query(
      "delete from public.channel_identities where shop_id = $1 and customer_id = $2",
      [ctx.shopId, ctx.customerId],
    );
    const customer = await q.query(
      `update public.customers
          set display_name = null, phone_e164 = null, email = null, anonymized_at = $3
        where shop_id = $1 and id = $2 and anonymized_at is null`,
      [ctx.shopId, ctx.customerId, ctx.now],
    );
    return {
      addresses_deleted: addresses.rowCount ?? 0,
      identities_deleted: identities.rowCount ?? 0,
      customers_anonymized: customer.rowCount ?? 0,
    };
  },
};
