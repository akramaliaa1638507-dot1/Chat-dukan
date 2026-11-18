import { PermanentJobError } from "../../jobs/errors.js";
import type { WebhookEventHandler, WebhookJobContext } from "../../jobs/registry.js";
import { InboundError } from "../conversations/inbound.js";
import type { InboundService } from "../conversations/inbound.js";
import { WHATSAPP_PROVIDER_KEY } from "./provider.js";
import { extractWhatsApp } from "./payload.js";
import type { SendRepo } from "./send-repo.js";

const E164_DIGITS = /^[1-9][0-9]{7,14}$/;

/**
 * Turns one accepted WhatsApp event into stored customer messages (phase 22A). Runs in the worker, inside the shop of the event.
 *  - the connected number (integration account) is looked up inside a transaction of this shop; a disabled or revoked account stores nothing;
 *  - every message goes through the one door `recordInbound` (identity, customer, conversation, de-duplication, limits), so a retry of the
 *    whole event after a crash only repeats harmless duplicates;
 *  - one bad message (an InboundError) is logged and skipped: it must not hold back the other messages of the same event;
 *  - status reports (sent, delivered, read, failed) of OUR messages move the message forward in one transaction (phase 22C); a report for
 *    a message we do not know (for example one sent from the phone itself) changes nothing.
 * The event is linked to the customer only when every message of it is from ONE sender: the link holds one customer, a second sender
 * would roll the whole event back (brief item 205).
 */
export function createWhatsAppHandler(deps: {
  inbound: InboundService;
  statuses: Pick<SendRepo, "applyStatus">;
}): WebhookEventHandler {
  return async (ctx) => {
    const x = extractWhatsApp(ctx.payload);
    if (x.messages.length === 0 && x.statuses.length === 0) return;
    if (x.messages.length > 0) await storeMessages(ctx, x);
    if (x.statuses.length > 0) {
      await ctx.inTx(async (q) => {
        for (const s of x.statuses)
          await deps.statuses.applyStatus(q, ctx.shopId, s.externalMessageId, s.status, s.reason);
      });
    }
  };

  async function storeMessages(
    ctx: WebhookJobContext,
    x: ReturnType<typeof extractWhatsApp>,
  ): Promise<void> {
    const phoneNumberId = x.phoneNumberIds.length === 1 ? x.phoneNumberIds[0] : undefined;
    if (!phoneNumberId)
      throw new PermanentJobError("whatsapp event does not name exactly one phone number");

    const accountId = await ctx.inTx(async (q) => {
      const { rows } = await q.query<{ id: string }>(
        "select id from public.integration_accounts where provider_key = $1 and external_account_id = $2 and status not in ('disabled', 'revoked') limit 2",
        [WHATSAPP_PROVIDER_KEY, phoneNumberId],
      );
      return rows.length === 1 ? (rows[0]?.id ?? null) : null;
    });
    if (!accountId) {
      ctx.logger.info("whatsapp number is not active for this shop; messages not stored");
      return;
    }

    const oneSender = new Set(x.messages.map((m) => m.from)).size === 1;
    let skipped = 0;
    let dropped = 0;
    for (const m of x.messages) {
      if (ctx.signal.aborted) throw new Error("job was aborted");
      try {
        const result = await deps.inbound.recordInbound(ctx.shopId, {
          channelKey: WHATSAPP_PROVIDER_KEY,
          externalId: m.from,
          externalMessageId: m.externalMessageId,
          contentType: m.contentType,
          text: m.text,
          ...(m.name ? { handle: m.name } : {}),
          ...(E164_DIGITS.test(m.from) ? { phone: `+${m.from}` } : {}),
          integrationAccountId: accountId,
          ...(oneSender ? { webhookEventId: ctx.event.id } : {}),
        });
        if (result.status === "dropped") dropped += 1;
      } catch (err) {
        if (!(err instanceof InboundError)) throw err;
        skipped += 1;
        ctx.logger.warn({ code: err.code }, "whatsapp message skipped");
      }
    }
    if (skipped > 0 || dropped > 0)
      ctx.logger.warn(
        { skipped, dropped, total: x.messages.length },
        "some whatsapp messages were not stored",
      );
  }
}
