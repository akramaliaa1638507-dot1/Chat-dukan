import type { Queryable } from "../../db/pool.js";

export type TelegramAccountStatus = "pending" | "connected" | "error" | "disabled" | "revoked";
export interface TelegramAccountRow {
  id: string;
  status: TelegramAccountStatus;
  external_account_id: string | null;
  capabilities: Record<string, unknown>;
  last_error: string | null;
}

/** Another shop already has this bot (the partial unique index of migration 64). */
export class BotTakenError extends Error {
  override readonly name = "BotTakenError";
  constructor() {
    super("this Telegram bot is connected to another shop");
  }
}

/** Runs on the Queryable of a shop transaction: row level security shows and accepts this shop's rows only. */
export interface TelegramConnectionRepo {
  /** The shop's Telegram accounts that are not revoked, oldest first. */
  list(q: Queryable, shopId: string): Promise<TelegramAccountRow[]>;
  /** A new pending account, or the same bot of the same shop again (then it goes back to pending and its error is cleared). Returns the id. */
  upsertPending(
    q: Queryable,
    shopId: string,
    botId: string,
    caps: { bot_username: string | null; bot_name: string },
  ): Promise<string>;
  setStatus(
    q: Queryable,
    shopId: string,
    accountId: string,
    status: "connected" | "error" | "revoked",
    lastError: string | null,
  ): Promise<void>;
}

export const pgTelegramConnectionRepo: TelegramConnectionRepo = {
  async list(q, shopId) {
    const { rows } = await q.query<TelegramAccountRow>(
      "select id, status, external_account_id, capabilities, last_error from public.integration_accounts where shop_id = $1 and provider_key = 'telegram' and status <> 'revoked' order by created_at, id",
      [shopId],
    );
    return rows;
  },
  async upsertPending(q, shopId, botId, caps) {
    try {
      const { rows } = await q.query<{ id: string }>(
        `insert into public.integration_accounts (shop_id, provider_type, provider_key, status, external_account_id, capabilities)
         values ($1, 'channel', 'telegram', 'pending', $2, $3::jsonb)
         on conflict (shop_id, provider_key, external_account_id) do update
           set status = 'pending', capabilities = excluded.capabilities, last_error = null, updated_at = now()
         returning id`,
        [shopId, botId, JSON.stringify(caps)],
      );
      const id = rows[0]?.id;
      if (!id) throw new Error("integration account was not written");
      return id;
    } catch (err) {
      if (typeof err === "object" && err !== null && (err as { code?: unknown }).code === "23505")
        throw new BotTakenError();
      throw err;
    }
  },
  async setStatus(q, shopId, accountId, status, lastError) {
    await q.query(
      "update public.integration_accounts set status = $3, last_error = $4, updated_at = now() where shop_id = $1 and id = $2 and provider_key = 'telegram'",
      [shopId, accountId, status, lastError],
    );
  },
};
