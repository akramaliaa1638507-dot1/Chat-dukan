import { createHash } from "node:crypto";
import type { WebhookEventHandler } from "../../jobs/registry.js";
import { InboundError } from "../conversations/inbound.js";
import type { InboundService } from "../conversations/inbound.js";
import { parseMetaPayload, type MetaChannel } from "./rules.js";

/** The message table allows 200 characters; a longer Meta message id is kept as its hash. */
export const storedMessageId = (mid: string): string => (mid.length <= 200 ? mid : `sha256:${createHash("sha256").update(mid).digest("hex")}`);

/** Stores the text messages of one accepted event, in the shop of the event, through the one inbound door (phase 221). */
export function createMetaHandler(deps: { channel: MetaChannel; inbound: InboundService }): WebhookEventHandler {
  return async (ctx) => {
    for (const m of parseMetaPayload(ctx.payload)) {
      if (m.channel !== deps.channel) continue;
      const accountId = await ctx.inTx(async (q) => {
        const { rows } = await q.query<{ id: string }>(
          "select id from public.integration_accounts where provider_key = $1 and external_account_id = $2 and status not in ('disabled', 'revoked') limit 2",
          [deps.channel, m.accountId],
        );
        return rows.length === 1 ? (rows[0]?.id ?? null) : null;
      });
      if (!accountId) {
        ctx.logger.info("meta account is not active for this shop; message not stored");
        continue;
      }
      if (ctx.signal.aborted) throw new Error("job was aborted");
      try {
        const result = await deps.inbound.recordInbound(ctx.shopId, {
          channelKey: deps.channel,
          externalId: m.senderId,
          externalMessageId: storedMessageId(m.messageId),
          contentType: "text",
          text: m.text,
          integrationAccountId: accountId,
          webhookEventId: ctx.event.id,
        });
        if (result.status === "dropped") ctx.logger.warn({ reason: result.reason }, "meta message was dropped");
      } catch (err) {
        if (!(err instanceof InboundError)) throw err;
        ctx.logger.warn({ code: err.code }, "meta message skipped");
      }
    }
  };
}
