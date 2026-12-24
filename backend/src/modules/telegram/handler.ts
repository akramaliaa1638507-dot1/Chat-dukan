import { PermanentJobError } from "../../jobs/errors.js";
import type { WebhookEventHandler } from "../../jobs/registry.js";
import { InboundError } from "../conversations/inbound.js";
import type { InboundService } from "../conversations/inbound.js";
import { TELEGRAM_PROVIDER_KEY } from "./provider.js";

const TYPES = new Set(["text", "image", "video", "document", "audio"]);
type Stored = {
  botId: string;
  chatId: string;
  externalMessageId: string;
  contentType: "text" | "image" | "video" | "document" | "audio";
  text: string;
  name: string | null;
  username: string | null;
};

/** Reads the payload that the provider stored (`{ update_id, bot_id, message }`); null for an event that carries no message (an ignored update, or a payload already blanked). */
function readStored(payload: unknown): Stored | null {
  const p =
    typeof payload === "object" && payload !== null ? (payload as Record<string, unknown>) : null;
  const m =
    typeof p?.["message"] === "object" && p["message"] !== null
      ? (p["message"] as Record<string, unknown>)
      : null;
  if (p === null || m === null) return null;
  const botId = p["bot_id"];
  const { chatId, externalMessageId, contentType, text, name, username } = m as Record<
    string,
    unknown
  >;
  if (typeof botId !== "string" || !/^[0-9]{5,20}$/.test(botId))
    throw new PermanentJobError("telegram event does not name its bot");
  if (
    typeof chatId !== "string" ||
    !/^-?[0-9]{1,20}$/.test(chatId) ||
    typeof externalMessageId !== "string" ||
    externalMessageId.length > 60
  )
    throw new PermanentJobError("telegram message is malformed");
  if (typeof contentType !== "string" || !TYPES.has(contentType) || typeof text !== "string")
    throw new PermanentJobError("telegram message is malformed");
  return {
    botId,
    chatId,
    externalMessageId,
    contentType: contentType as Stored["contentType"],
    text,
    name: typeof name === "string" ? name : null,
    username: typeof username === "string" ? username : null,
  };
}

/**
 * Turns one accepted Telegram event into one stored customer message (phase 166, docs/14). Runs in the worker, inside the shop of the event, like the WhatsApp handler:
 *  - the connected bot (integration account) is looked up inside a transaction of this shop by the bot id; a disabled or revoked bot stores nothing;
 *  - the message goes through the one door `recordInbound` (identity, customer, conversation, de-duplication, limits), so a retry of the event only repeats harmless duplicates;
 *  - a message the door refuses (InboundError) is logged and skipped;
 *  - no phone number is passed: Telegram does not prove one. The customer id is the chat id.
 * Files, voice notes and pictures are NOT downloaded in this phase: they arrive as their text marker (`[image]`), like a WhatsApp file that could not be stored.
 */
export function createTelegramHandler(deps: { inbound: InboundService }): WebhookEventHandler {
  return async (ctx) => {
    const m = readStored(ctx.payload);
    if (m === null) return;
    const accountId = await ctx.inTx(async (q) => {
      const { rows } = await q.query<{ id: string }>(
        "select id from public.integration_accounts where provider_key = $1 and external_account_id = $2 and status not in ('disabled', 'revoked') limit 2",
        [TELEGRAM_PROVIDER_KEY, m.botId],
      );
      return rows.length === 1 ? (rows[0]?.id ?? null) : null;
    });
    if (!accountId) {
      ctx.logger.info("telegram bot is not active for this shop; message not stored");
      return;
    }
    if (ctx.signal.aborted) throw new Error("job was aborted");
    try {
      const handle = m.name ?? (m.username ? `@${m.username}` : null);
      const result = await deps.inbound.recordInbound(ctx.shopId, {
        channelKey: TELEGRAM_PROVIDER_KEY,
        externalId: m.chatId,
        externalMessageId: m.externalMessageId,
        contentType: m.contentType,
        text: m.text,
        ...(handle ? { handle } : {}),
        integrationAccountId: accountId,
        webhookEventId: ctx.event.id,
      });
      if (result.status === "dropped")
        ctx.logger.warn({ reason: result.reason }, "telegram message was dropped");
    } catch (err) {
      if (!(err instanceof InboundError)) throw err;
      ctx.logger.warn({ code: err.code }, "telegram message skipped");
    }
  };
}
