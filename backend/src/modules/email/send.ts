import { PermanentJobError, RetryLaterError } from "../../jobs/errors.js";
import type { OutboxHandler } from "../../jobs/registry.js";
import { DeliveryError, type EmailSender } from "../notifications/providers.js";
import type { SendRepo } from "../whatsapp/send-repo.js";
import { normalizeEmail } from "./rules.js";

/**
 * Sends one stored reply of an email conversation (phase 206). Known gap: a timeout after SendGrid accepted the mail,
 * or a worker death before `markSent`, sends it twice.
 */
export function createEmailSendHandler(deps: { repo: Pick<SendRepo, "load" | "markSent" | "markFailed">; sender: EmailSender; inboundDomain: string }): OutboxHandler {
  const { repo, sender, inboundDomain } = deps;
  return async (ctx) => {
    const messageId = ctx.event.payload["messageId"];
    if (typeof messageId !== "string" || messageId.length === 0) throw new PermanentJobError("email.send event without a message id");

    const job = await ctx.inTx((q) => repo.load(q, ctx.shopId, messageId));
    if (!job) return;
    if (job.channel_key !== "email" || job.direction !== "out") throw new PermanentJobError("email.send event for a message that is not an outgoing email");
    if (job.delivery_status !== "queued" || job.external_message_id !== null) return;

    const fail = async (reason: string): Promise<void> => {
      await ctx.inTx((q) => repo.markFailed(q, ctx.shopId, messageId, reason));
    };

    if (job.content_type !== "text" || !job.text) return fail("unsupported_content");
    const to = normalizeEmail(job.recipient.replace(/^unverified:/, ""));
    if (!to) return fail("email_bad_recipient");
    const address = await ctx.inTx(async (q) => (await q.query<{ local_part: string }>("select local_part from public.email_addresses where shop_id = $1", [ctx.shopId])).rows[0]);
    if (!address) return fail("email_no_address");

    try {
      await sender.send(to, { from: `${address.local_part}@${inboundDomain}`, subject: "Reply to your message", text: job.text });
    } catch (err) {
      if (err instanceof DeliveryError && err.kind === "rejected") return fail("email_rejected");
      throw new RetryLaterError("email send could not be completed", undefined);
    }
    await ctx.inTx((q) => repo.markSent(q, ctx.shopId, messageId, `email:${messageId}`));
  };
}
