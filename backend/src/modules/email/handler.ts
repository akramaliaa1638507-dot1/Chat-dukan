import type { WebhookEventHandler } from "../../jobs/registry.js";
import { InboundError, type InboundService } from "../conversations/inbound.js";

/** Turns one accepted email event into one customer message (phase 208). The shop comes from the event, never from the payload. */
export function createEmailHandler(deps: { inbound: InboundService }): WebhookEventHandler {
  return async (ctx) => {
    const p = (ctx.payload ?? {}) as { shopKey?: unknown; identity?: unknown; text?: unknown };
    const { shopKey, identity, text } = p;
    if (typeof shopKey !== "string" || typeof identity !== "string" || typeof text !== "string") return; // ignored or blanked
    const accountId = await ctx.inTx(async (q) => {
      const { rows } = await q.query<{ id: string }>(
        "select id from public.integration_accounts where provider_key = 'email' and external_account_id = $1 and status = 'connected'",
        [shopKey],
      );
      return rows[0]?.id ?? null;
    });
    if (!accountId) return;
    try {
      const result = await deps.inbound.recordInbound(ctx.shopId, {
        channelKey: "email",
        externalId: identity,
        externalMessageId: `email:${ctx.event.id}`,
        contentType: "text",
        text,
        handle: identity.slice(0, 120),
        integrationAccountId: accountId,
        webhookEventId: ctx.event.id,
      });
      if (result.status === "dropped") ctx.logger.warn({ reason: result.reason }, "email was dropped");
    } catch (err) {
      if (!(err instanceof InboundError)) throw err;
      ctx.logger.warn({ code: err.code }, "email skipped");
    }
  };
}
