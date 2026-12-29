import { SHOP_SLUG_PATTERN, WEB_CHAT_LIMITS } from "@chatdukan/shared";
import type { PublicChatConfig, PublicChatMessages, PublicChatSendRequest, PublicChatSent, PublicChatSession, SetWebChatRequest, WebChatState } from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import type { ChannelGate } from "../feature-flags/channel-gate.js";
import type { Policy } from "../../ratelimit/limiter.js";
import { InboundError } from "../conversations/inbound.js";
import type { InboundService } from "../conversations/inbound.js";
import type { ConversationsRepo } from "../conversations/repo.js";
import { issueVisitorToken, verifyVisitorToken } from "./token.js";
import { WebChatNotActiveError } from "./repo.js";
import type { WebChatRepo } from "./repo.js";

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, { get: () => () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")) });

export const CHANNEL_KEY = "web_chat";

// ---------------------------------------------------------------- the public chat (a visitor of a merchant's website)

export interface PublicWebChatService {
  /** `slug` and `token` come from the visitor and are untrusted. */
  config(slug: string): Promise<PublicChatConfig>;
  session(slug: string): Promise<PublicChatSession>;
  send(slug: string, token: string | undefined, body: PublicChatSendRequest): Promise<PublicChatSent>;
  messages(slug: string, token: string | undefined): Promise<PublicChatMessages>;
}
export const unavailablePublicWebChatService: PublicWebChatService = unavailable<PublicWebChatService>();

/** One answer for "no such chat": a malformed slug, an unknown slug, a widget that is off and a shop that is not active look the same. */
const notFound = () => new HttpError(404, "not_found", "Not found");
const badSession = () => new HttpError(401, "invalid_session", "The chat session is not valid");

export interface ShopLimiter {
  check(policy: Policy, key: string): Promise<{ allowed: boolean }>;
}

/**
 * Two transactions per call, on purpose (like the public catalog): the first has no shop and no person and only asks which shop the
 * slug belongs to (a definer function that answers only for an active shop with the widget on). Everything after that runs for THAT shop
 * with the id the database gave us, never one the visitor sent. A visitor reaches only the conversation of their own identity, found
 * from the signed token. A message goes through the same door as every other channel (recordInbound), so identity, customer,
 * conversation, de-duplication and per customer limits are shared, not copied. Nothing is stored when the widget merely opens.
 * Not done here (later phases): telling the merchant (23), starting the AI (33A), attachments, a visitor reading the history on a new device.
 */
export function createPublicWebChatService(deps: {
  tx: TxRunner;
  repo: WebChatRepo;
  conversations: ConversationsRepo;
  inbound: InboundService;
  limiter: ShopLimiter;
  /** Counted per shop: the whole widget of one shop cannot flood its inbox, whatever the visitors do. */
  shopPolicy: Policy;
  secret: string;
  /** Phase 259: off = no new visitor session and no new message. Reading old messages stays. */
  gate?: ChannelGate;
}): PublicWebChatService {
  const { tx, repo, conversations, inbound, limiter, shopPolicy, secret } = deps;

  async function resolve(slug: string) {
    if (!SHOP_SLUG_PATTERN.test(slug)) throw notFound();
    const shop = await tx.inJobTx(null, (q) => repo.resolveShop(q, slug));
    if (!shop) throw notFound();
    return shop;
  }

  function visitorOf(shopId: string, token: string | undefined): string {
    const visitor = verifyVisitorToken(secret, shopId, token);
    if (visitor === null) throw badSession();
    return visitor;
  }

  async function requireOn(shopId: string): Promise<void> {
    if (deps.gate && !(await deps.gate.isOn(shopId, "web_chat"))) throw new HttpError(503, "channel_off", "This chat is switched off for now");
  }

  return {
    async config(slug) {
      const shop = await resolve(slug);
      return { shop: { name: shop.name, language: shop.language } };
    },

    async session(slug) {
      const shop = await resolve(slug);
      await requireOn(shop.shop_id);
      return { token: issueVisitorToken(secret, shop.shop_id) };
    },

    async send(slug, token, body) {
      const shop = await resolve(slug);
      const visitorId = visitorOf(shop.shop_id, token);
      if (!(await limiter.check(shopPolicy, shop.shop_id)).allowed) throw new HttpError(429, "rate_limited", "Too many messages, try again in a moment");
      await requireOn(shop.shop_id);
      let result: Awaited<ReturnType<InboundService["recordInbound"]>>;
      try {
        result = await inbound.recordInbound(shop.shop_id, {
          channelKey: CHANNEL_KEY,
          externalId: visitorId,
          externalMessageId: body.client_message_id,
          contentType: "text",
          text: body.text,
          ...(body.name ? { handle: body.name } : {}),
        });
      } catch (err) {
        if (err instanceof InboundError) throw new HttpError(422, "validation_error", "Validation failed");
        throw err;
      }
      if (result.status === "dropped") throw new HttpError(429, "rate_limited", "Too many messages, try again in a moment");
      return { id: result.messageId, duplicate: result.status === "duplicate" };
    },

    async messages(slug, token) {
      const shop = await resolve(slug);
      const visitorId = visitorOf(shop.shop_id, token);
      return tx.inJobTx(shop.shop_id, async (q) => {
        const identity = await conversations.findIdentity(q, shop.shop_id, CHANNEL_KEY, visitorId);
        const conversationId = identity ? await conversations.findConversationIdByIdentity(q, shop.shop_id, identity.id) : null;
        // A visitor who has not written yet has no conversation: an empty answer, not an error.
        if (!conversationId) return { messages: [] };
        const rows = await conversations.listMessages(q, shop.shop_id, conversationId, null, WEB_CHAT_LIMITS.historyLength);
        if (rows === "bad_cursor") return { messages: [] };
        await repo.markDelivered(q, shop.shop_id, conversationId);
        // Newest first from the repo; a chat reads oldest first. Only plain text is shown to the visitor.
        const messages = rows
          .slice(0, WEB_CHAT_LIMITS.historyLength)
          .filter((m) => m.text !== null && m.text !== "")
          .map((m) => ({ id: m.id, from: m.direction === "in" ? ("visitor" as const) : ("shop" as const), text: m.text as string, created_at: m.created_at }))
          .reverse();
        return { messages };
      });
    },
  };
}

// ---------------------------------------------------------------- the merchant switch

export interface WebChatPageService {
  get(userId: string, shop: { id: string }): Promise<WebChatState>;
  set(userId: string, shop: { id: string }, body: SetWebChatRequest, requestId?: string): Promise<WebChatState>;
}
export const unavailableWebChatPageService: WebChatPageService = unavailable<WebChatPageService>();

/**
 * Reading and changing it need integrations.manage (both checked in the route). Turning the widget on or off is ONE transaction: the
 * database function re-checks the member, the permission, the human actor and the shop status, and an audit entry is written in the
 * same transaction, only when the value really changed.
 */
export function createWebChatPageService(deps: { tx: TxRunner; repo: WebChatRepo }): WebChatPageService {
  const { tx, repo } = deps;
  const stateOf = (row: { slug: string; enabled: boolean; status: string }): WebChatState => ({ enabled: row.enabled, slug: row.slug, can_enable: row.status === "active" });
  return {
    get: (userId, shop) =>
      tx.inShopTx(userId, shop.id, async (q) => {
        const row = await repo.load(q, shop.id);
        if (!row) throw new HttpError(404, "not_found", "Not found");
        return stateOf(row);
      }),

    async set(userId, shop, body, requestId) {
      try {
        return await tx.inShopTx(userId, shop.id, async (q) => {
          const previous = await repo.setEnabled(q, shop.id, body.enabled);
          if (previous !== body.enabled) {
            await writeAudit(q, {
              shopId: shop.id,
              actor: { type: "user", id: userId },
              action: body.enabled ? "web_chat.enable" : "web_chat.disable",
              entityType: "shop",
              entityId: shop.id,
              before: { enabled: previous },
              after: { enabled: body.enabled },
              ...(requestId ? { requestId } : {}),
            });
          }
          const row = await repo.load(q, shop.id);
          if (!row) throw new HttpError(404, "not_found", "Not found");
          return stateOf(row);
        });
      } catch (err) {
        if (err instanceof WebChatNotActiveError) throw new HttpError(409, "shop_not_active", "This shop cannot be changed right now");
        throw err;
      }
    },
  };
}
