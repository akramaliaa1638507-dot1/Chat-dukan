import { PermanentJobError, RetryLaterError } from "../../jobs/errors.js";
import type { OutboxHandler } from "../../jobs/registry.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import type { SendRepo } from "../whatsapp/send-repo.js";
import { botIdOfToken, splitText } from "./api.js";
import type { TelegramClient } from "./client.js";
import { loadTelegramCredentials } from "./credentials.js";
import { TELEGRAM_PROVIDER_KEY } from "./provider.js";

/**
 * Sends one stored reply on a Telegram conversation (phase 168, docs/14). The event carries the message id only; the text is read inside a transaction of this shop.
 * The message table, the customer's chat id and the connected bot come from the same query the WhatsApp send uses (`SendRepo.load`: `recipient` is the chat id and
 * `phone_number_id` is the bot id here). Order of work, like the WhatsApp send:
 *  1. read; a message that is no longer `queued` is left alone;
 *  2. checks that need no outside call, each ending in a FINAL `failed` with a short code the screens can show: `unsupported_content` (only text is sent),
 *     `telegram_not_connected` (no connected bot, or the stored token belongs to another bot), `telegram_no_credential`;
 *  3. the token comes from the credential store, then the calls to Telegram, outside any transaction, ONE per part of at most 4096 characters, a second apart;
 *  4. Telegram said: the person blocked the bot (`bot_blocked`), the chat is gone (`chat_not_found`), the token is no longer valid (`bad_token`) or anything else final (`telegram_rejected`):
 *     `failed`, final. Slow down or not reachable: the event is tried again, after the wait Telegram named when it named one;
 *  5. write: `<chat id>:<message id>` of the FIRST part and `sent`.
 * Known gaps: (a) if the worker dies between steps 3 and 5 a retry sends the text again (Telegram has no repeat marker, same as brief item 213 for WhatsApp);
 * (b) if the FIRST part was accepted and a LATER part fails, the message is marked `sent` and the rest is lost, because trying again would send the first part twice; it is logged.
 */
export function createTelegramSendHandler(deps: {
  repo: Pick<SendRepo, "load" | "markSent" | "markFailed">;
  client: Pick<TelegramClient, "sendText">;
  credentials: CredentialStore;
  sleep?: (ms: number) => Promise<void>;
}): OutboxHandler {
  const { repo, client, credentials } = deps;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  return async (ctx) => {
    const messageId = ctx.event.payload["messageId"];
    if (typeof messageId !== "string" || messageId.length === 0)
      throw new PermanentJobError("telegram.send event without a message id");

    const job = await ctx.inTx((q) => repo.load(q, ctx.shopId, messageId));
    if (!job) {
      ctx.logger.warn("message to send was not found for this shop");
      return;
    }
    if (job.channel_key !== TELEGRAM_PROVIDER_KEY || job.direction !== "out")
      throw new PermanentJobError(
        "telegram.send event for a message that is not an outgoing Telegram message",
      );
    if (job.delivery_status !== "queued" || job.external_message_id !== null) return;

    const fail = async (reason: string): Promise<void> => {
      await ctx.inTx((q) => repo.markFailed(q, ctx.shopId, messageId, reason));
      ctx.logger.info({ reason }, "telegram reply failed without being sent");
    };

    if (job.content_type !== "text" || !job.text) return fail("unsupported_content");
    if (!job.integration_account_id || !job.phone_number_id || job.account_status !== "connected")
      return fail("telegram_not_connected");
    if (!/^-?[0-9]{1,20}$/.test(job.recipient)) return fail("telegram_rejected");

    const creds = await loadTelegramCredentials(
      credentials,
      ctx.shopId,
      job.integration_account_id,
    );
    if (!creds) return fail("telegram_no_credential");
    if (botIdOfToken(creds.botToken) !== job.phone_number_id) return fail("telegram_not_connected");

    const parts = splitText(job.text);
    if (parts.length === 0) return fail("unsupported_content");
    let firstId: string | null = null;
    for (let i = 0; i < parts.length; i += 1) {
      if (ctx.signal.aborted) throw new Error("job was aborted");
      if (i > 0) await sleep(1100);
      const out = await client.sendText(creds.botToken, job.recipient, parts[i]!);
      if (out.kind === "ok") {
        if (i === 0) firstId = out.messageId ?? "0";
        continue;
      }
      if (i > 0) {
        ctx.logger.warn(
          { part: i + 1, of: parts.length, kind: out.kind },
          "a later part of a telegram reply was not sent; the message is kept as sent",
        );
        break;
      }
      if (out.kind === "retry_later")
        throw new RetryLaterError(
          "telegram send could not be completed",
          out.afterSeconds ?? undefined,
        );
      return fail(
        out.reason === "unknown" || out.reason === "bad_request" ? "telegram_rejected" : out.reason,
      );
    }
    if (
      !(await ctx.inTx((q) =>
        repo.markSent(q, ctx.shopId, messageId, `${job.recipient}:${firstId}`),
      ))
    )
      ctx.logger.warn("message was no longer queued after it was sent");
  };
}
