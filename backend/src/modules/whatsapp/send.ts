import { whatsAppWindow } from "@chatdukan/shared";
import { PermanentJobError, RetryLaterError } from "../../jobs/errors.js";
import type { OutboxHandler } from "../../jobs/registry.js";
import type { ChannelGate } from "../feature-flags/channel-gate.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import { GraphError } from "../whatsapp-connection/graph.js";
import type { GraphClient } from "../whatsapp-connection/graph.js";
import { WHATSAPP_PROVIDER_KEY } from "./provider.js";
import type { SendRepo } from "./send-repo.js";

/**
 * Sends one stored merchant reply on WhatsApp (phase 22C). The event carries the message id only; the text is read from the message
 * inside a transaction of this shop. Order of work and why:
 *  1. read (transaction): the message, the customer's WhatsApp id, the shop's number and the time of the customer's last message;
 *  2. checks that need no outside call, each ending in a FINAL `failed` with a short code the merchant screens can show:
 *     `unsupported_content` (only text and templates are sent), `window_closed` (a TEXT, more than 24 hours since the customer wrote: a
 *     template is needed), `template_not_approved` (a template that Meta no longer approves), `not_connected` (no active number), `no_credential`.
 *     A template (phase 22D) is allowed at any time, so it skips the window check;
 *  3. the token comes from the credential store (own transaction), then ONE call to Meta, outside any transaction;
 *  4. Meta said no (a 4xx): `failed` / `rejected`, final. Meta could not be reached or said "slow down": the event is tried again;
 *  5. write (transaction): the id Meta gave and `sent`.
 * A message that is no longer `queued` (already sent, failed or edited by a retry) is left alone. Known gap (brief item 213): if the worker
 * dies between steps 3 and 5 the retry sends the text again, because Meta's send call has no way to say "this is a repeat".
 */
export function createWhatsAppSendHandler(deps: { repo: SendRepo; graph: GraphClient; credentials: CredentialStore; now?: () => Date; gate?: ChannelGate }): OutboxHandler {
  const { repo, graph, credentials } = deps;
  const now = deps.now ?? (() => new Date());

  return async (ctx) => {
    const messageId = ctx.event.payload["messageId"];
    if (typeof messageId !== "string" || messageId.length === 0) throw new PermanentJobError("whatsapp.send event without a message id");

    const job = await ctx.inTx((q) => repo.load(q, ctx.shopId, messageId));
    if (!job) {
      ctx.logger.warn("message to send was not found for this shop");
      return;
    }
    if (job.channel_key !== WHATSAPP_PROVIDER_KEY || job.direction !== "out") throw new PermanentJobError("whatsapp.send event for a message that is not an outgoing WhatsApp message");
    if (job.delivery_status !== "queued" || job.external_message_id !== null) return;

    const fail = async (reason: string): Promise<void> => {
      await ctx.inTx((q) => repo.markFailed(q, ctx.shopId, messageId, reason));
      ctx.logger.info({ reason }, "whatsapp reply failed without being sent");
    };

    // Phase 259: WhatsApp switched off by platform staff. Final, so nothing goes out late when it is switched on again.
    if (deps.gate && !(await deps.gate.isOn(ctx.shopId, "whatsapp"))) return fail("channel_off");

    const isTemplate = job.content_type === "template";
    if (isTemplate) {
      if (!job.template_name || !job.template_language || !job.template_params) return fail("unsupported_content");
      if (job.template_status !== "approved") return fail("template_not_approved");
    } else {
      if (job.content_type !== "text" || !job.text) return fail("unsupported_content");
      if (!whatsAppWindow(job.last_inbound_at, now()).open) return fail("window_closed");
    }
    if (!job.integration_account_id || !job.phone_number_id || job.account_status !== "connected") return fail("not_connected");

    const token = await credentials.get(ctx.shopId, job.integration_account_id, { type: "system" });
    if (!token) return fail("no_credential");

    let externalId: string;
    try {
      externalId =
        isTemplate && job.template_name && job.template_language && job.template_params
          ? await graph.sendTemplate(token, job.phone_number_id, job.recipient, { name: job.template_name, language: job.template_language, params: job.template_params })
          : await graph.sendText(token, job.phone_number_id, job.recipient, job.text ?? "");
    } catch (err) {
      if (err instanceof GraphError && err.kind === "rejected") return fail("rejected");
      throw new RetryLaterError("whatsapp send could not be completed");
    }
    if (!(await ctx.inTx((q) => repo.markSent(q, ctx.shopId, messageId, externalId)))) ctx.logger.warn("message was no longer queued after it was sent");
  };
}
