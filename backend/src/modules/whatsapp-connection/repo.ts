import type { Queryable } from "../../db/pool.js";

export type WhatsAppAccountStatus = "pending" | "connected" | "error" | "disabled" | "revoked";

export interface WhatsAppAccountRow {
  id: string;
  status: WhatsAppAccountStatus;
  external_account_id: string | null;
  capabilities: Record<string, unknown>;
  last_error: string | null;
}

export interface WhatsAppCapabilities {
  waba_id: string;
  display_phone_number: string | null;
  verified_name: string | null;
}

/** Another shop already has this number (the partial unique index of migration 20). */
export class NumberTakenError extends Error {
  override readonly name = "NumberTakenError";
  constructor() {
    super("this WhatsApp number is connected to another shop");
  }
}

/** Runs on the Queryable of a shop transaction: row level security shows and accepts this shop's rows only. */
export interface ConnectionRepo {
  list(q: Queryable, shopId: string): Promise<WhatsAppAccountRow[]>;
  /** A new pending account, or the same number of the same shop again (then it goes back to pending and its error is cleared). Returns the id. */
  upsertPending(
    q: Queryable,
    shopId: string,
    phoneNumberId: string,
    caps: WhatsAppCapabilities,
  ): Promise<string>;
  setStatus(
    q: Queryable,
    shopId: string,
    accountId: string,
    status: "connected" | "error",
    lastError: string | null,
  ): Promise<void>;
}

export const pgConnectionRepo: ConnectionRepo = {
  async list(q, shopId) {
    const { rows } = await q.query<WhatsAppAccountRow>(
      "select id, status, external_account_id, capabilities, last_error from public.integration_accounts where shop_id = $1 and provider_key = 'whatsapp' order by created_at, id",
      [shopId],
    );
    return rows;
  },

  async upsertPending(q, shopId, phoneNumberId, caps) {
    try {
      const { rows } = await q.query<{ id: string }>(
        `insert into public.integration_accounts (shop_id, provider_type, provider_key, status, external_account_id, capabilities)
         values ($1, 'channel', 'whatsapp', 'pending', $2, $3::jsonb)
         on conflict (shop_id, provider_key, external_account_id) do update
           set status = 'pending', capabilities = excluded.capabilities, last_error = null, updated_at = now()
         returning id`,
        [shopId, phoneNumberId, JSON.stringify(caps)],
      );
      const id = rows[0]?.id;
      if (!id) throw new Error("integration account was not written");
      return id;
    } catch (err) {
      if (typeof err === "object" && err !== null && (err as { code?: string }).code === "23505")
        throw new NumberTakenError();
      throw err;
    }
  },

  async setStatus(q, shopId, accountId, status, lastError) {
    await q.query(
      "update public.integration_accounts set status = $3, last_error = $4, updated_at = now() where shop_id = $1 and id = $2",
      [shopId, accountId, status, lastError],
    );
  },
};
