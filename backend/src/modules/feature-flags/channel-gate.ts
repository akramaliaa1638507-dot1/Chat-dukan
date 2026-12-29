import type { TxRunner } from "../../db/pool.js";
import type { OutboxHandler } from "../../jobs/registry.js";
import type { FeatureFlagsService } from "./service.js";

/**
 * Phase 259: may a channel take NEW work for this shop? Asks the flags of the admin screen (global, the shop's country, the shop).
 * Old records and history are not touched. If the flags cannot be read the error goes up: a caller never guesses "on".
 */
export type GatedChannel = "whatsapp" | "web_chat" | "telegram" | "messenger" | "instagram" | "shopify" | "woocommerce" | "google_sheets";
export interface ChannelGate {
  isOn(shopId: string, channel: GatedChannel): Promise<boolean>;
}

export function createChannelGate(deps: { tx: Pick<TxRunner, "inJobTx">; flags: Pick<FeatureFlagsService, "isEnabled"> }): ChannelGate {
  return {
    async isOn(shopId, channel) {
      const country = await deps.tx.inJobTx(null, async (q) => {
        const { rows } = await q.query<{ country: string | null }>("select private.shop_country($1) as country", [shopId]);
        return rows[0]?.country ?? null;
      });
      return deps.flags.isEnabled(`channel.${channel}.enabled`, { shopId, country });
    },
  };
}

/**
 * Phase 261: a sync job of a switched off integration does nothing and is finished. It is not failed: a global switch would otherwise
 * fill the dead-letter list with every order of every shop.
 */
export function gatedHandler(gate: ChannelGate, channel: GatedChannel, handler: OutboxHandler): OutboxHandler {
  return async (ctx) => {
    if (!(await gate.isOn(ctx.shopId, channel))) {
      ctx.logger.info({ channel }, "integration is switched off: job skipped");
      return;
    }
    await handler(ctx);
  };
}
