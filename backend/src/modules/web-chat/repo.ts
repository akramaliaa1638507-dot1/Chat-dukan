import type { Queryable } from "../../db/pool.js";

export interface WebChatShopRow {
  shop_id: string;
  name: string;
  language: string;
}

export interface WebChatPageRow {
  slug: string;
  enabled: boolean;
  status: string;
}

export class WebChatNotActiveError extends Error {
  constructor() {
    super("The shop is not active");
    this.name = "WebChatNotActiveError";
  }
}

export interface WebChatRepo {
  /** The shop behind a slug, only when it is active and its widget is on (definer function of migration 19). */
  resolveShop(q: Queryable, slug: string): Promise<WebChatShopRow | null>;
  load(q: Queryable, shopId: string): Promise<WebChatPageRow | null>;
  /** Returns the PREVIOUS value (private.set_web_chat_enabled checks membership, integrations.manage, a human actor and the status). */
  setEnabled(q: Queryable, shopId: string, enabled: boolean): Promise<boolean>;
  /** Replies that reached the visitor's screen are now delivered. Moves forward only (a trigger refuses to go back). */
  markDelivered(q: Queryable, shopId: string, conversationId: string): Promise<void>;
}

function code(err: unknown): string | undefined {
  return typeof err === "object" && err !== null ? (err as { code?: string }).code : undefined;
}

export const pgWebChatRepo: WebChatRepo = {
  async resolveShop(q, slug) {
    const { rows } = await q.query<WebChatShopRow>(
      "select shop_id, name, language from private.public_web_chat_shop($1)",
      [slug],
    );
    return rows[0] ?? null;
  },

  async load(q, shopId) {
    const { rows } = await q.query<{ slug: string; web_chat_enabled: boolean; status: string }>(
      "select slug, web_chat_enabled, status from public.shops where id = $1",
      [shopId],
    );
    const r = rows[0];
    return r ? { slug: r.slug, enabled: r.web_chat_enabled, status: r.status } : null;
  },

  async setEnabled(q, shopId, enabled) {
    try {
      const { rows } = await q.query<{ previous: boolean }>(
        "select private.set_web_chat_enabled($1, $2) as previous",
        [shopId, enabled],
      );
      return rows[0]?.previous === true;
    } catch (err) {
      if (code(err) === "CD042") throw new WebChatNotActiveError();
      throw err;
    }
  },

  async markDelivered(q, shopId, conversationId) {
    await q.query(
      "update public.messages set delivery_status = 'delivered', delivered_at = now() where shop_id = $1 and conversation_id = $2 and direction = 'out' and delivery_status in ('queued', 'sent')",
      [shopId, conversationId],
    );
  },
};
