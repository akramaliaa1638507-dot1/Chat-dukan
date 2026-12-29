import { PermanentJobError, RetryLaterError } from "../../jobs/errors.js";
import type { OutboxHandler } from "../../jobs/registry.js";
import type { ChannelGate } from "../feature-flags/channel-gate.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import { storedMessageId } from "./handler.js";
import type { SendRepo } from "../whatsapp/send-repo.js";
import { splitByBytes, type MetaClient } from "./client.js";
import { canReply } from "./rules.js";

/**
 * Sends one stored reply on Messenger or Instagram (phase 222), like the Telegram send. The stored secret of the
 * account is the Page access token itself (223 stores it). A retry after a lost answer can send the text twice.
 */
export function createMetaSendHandler(deps: { repo: Pick<SendRepo, "load" | "markSent" | "markFailed">; client: MetaClient; credentials: Pick<CredentialStore, "get">; now?: () => number; gate?: ChannelGate }): OutboxHandler {
  const now = deps.now ?? Date.now;
  return async (ctx) => {
    const messageId = ctx.event.payload["messageId"];
    if (typeof messageId !== "string" || !messageId) throw new PermanentJobError("meta.send event without a message id");
    const job = await ctx.inTx((q) => deps.repo.load(q, ctx.shopId, messageId));
    if (!job) return;
    if ((job.channel_key !== "messenger" && job.channel_key !== "instagram") || job.direction !== "out") throw new PermanentJobError("meta.send event for another kind of message");
    if (job.delivery_status !== "queued" || job.external_message_id !== null) return;

    const fail = async (reason: string): Promise<void> => {
      await ctx.inTx((q) => deps.repo.markFailed(q, ctx.shopId, messageId, reason));
      ctx.logger.info({ reason }, "meta reply failed without being sent");
    };
    if (deps.gate && !(await deps.gate.isOn(ctx.shopId, job.channel_key))) return fail("channel_off");
    if (job.content_type !== "text" || !job.text) return fail("unsupported_content");
    if (!job.integration_account_id || job.account_status !== "connected") return fail("meta_not_connected");
    if (!canReply(job.last_inbound_at === null ? null : new Date(job.last_inbound_at).getTime(), now())) return fail("outside_window");
    const token = await deps.credentials.get(ctx.shopId, job.integration_account_id, { type: "system" });
    if (!token) return fail("meta_no_credential");

    let firstId: string | null = null;
    for (const part of splitByBytes(job.text)) {
      if (ctx.signal.aborted && firstId === null) throw new Error("job was aborted");
      const out = await deps.client.sendText(token, job.recipient, part);
      if (out.kind === "ok") {
        firstId ??= out.messageId;
        continue;
      }
      // A later part failed: trying again would repeat the first part, so the message stays sent.
      if (firstId !== null) break;
      if (out.kind === "retry_later") throw new RetryLaterError("meta send could not be completed");
      return fail(out.reason);
    }
    if (firstId === null) return fail("unsupported_content");
    const id = storedMessageId(firstId);
    await ctx.inTx((q) => deps.repo.markSent(q, ctx.shopId, messageId, id));
  };
}
