import { z } from "zod";
import type { Queryable } from "../../../db/pool.js";
import { ToolFailure } from "./executor.js";
import type { ToolDefinition, ToolRegistry } from "./registry.js";

/**
 * Phase 144 (first approval tool after old 39B): the PRICE CHANGE tool of the merchant assistant (docs/05 section 7.2, risk class `sensitive`, level 3).
 * `catalog.price_change` PROPOSES a new price (in minor units, 1 to 1,000,000,000) for ONE variant. The call never changes anything by itself: the executor turns it into an action proposal, a person who holds `ai.approve` AND
 * `catalog.write` approves it in the approval inbox, and only then the worker runs `execute` with the key `proposal:<id>`. The model supplies a variant id and a price, nothing else (no names, no free text: a proposal holds
 * ids and numbers only). The line a person reads is written by `summarize` from those two values; it cannot show the product name or the old price, which a screen may look up by the id.
 * `execute` does not pass the variant or the price to the database: the function of migration 58 reads them from the approved proposal row, and refuses unless that proposal is executing for this agent and run. So the price that
 * changes is exactly the one a person approved. There is no limit (a sensitive tool has none: every change is approved). Phase 145: a shop can grant it at level 3 (set-up and both set-up screens), and the approval cards show the product name and the current price by looking the variant up.
 */
export interface PriceChangesRepo {
  apply(
    q: Queryable,
    i: { effectKey: string; agentId: string; runId: string },
  ): Promise<{ variantId: string; oldPriceMinor: number; newPriceMinor: number; changed: boolean }>;
}

export const pgPriceChangesRepo: PriceChangesRepo = {
  async apply(q, i) {
    const { rows } = await q.query<{
      variant_id: string;
      old_price_minor: string;
      new_price_minor: string;
      changed: boolean;
    }>(
      "select variant_id, old_price_minor, new_price_minor, changed from private.ai_apply_price_change($1, $2, $3)",
      [i.effectKey, i.agentId, i.runId],
    );
    const r = rows[0];
    if (!r) throw new ToolFailure("no_price_change");
    return {
      variantId: r.variant_id,
      oldPriceMinor: Number(r.old_price_minor),
      newPriceMinor: Number(r.new_price_minor),
      changed: r.changed,
    };
  },
};

/** The refusals of migration 58 as short reasons a person can read in the call record; anything else is a plain tool error. */
export function priceChangeFailure(err: unknown): ToolFailure | unknown {
  const code =
    typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  switch (code) {
    case "P0002":
      return new ToolFailure("variant_not_found");
    case "CD137":
      return new ToolFailure("agent_or_run_not_of_shop");
    case "CD139":
      return new ToolFailure("variant_archived");
    case "CD145":
      return new ToolFailure("not_an_approved_proposal");
    case "22023":
      return new ToolFailure("approved_input_invalid");
    default:
      return err;
  }
}

const priceIn = z
  .object({
    variant_id: z.string().uuid(),
    new_price_minor: z.number().int().min(1).max(1_000_000_000),
  })
  .strict();
const priceOut = z.object({
  variant_id: z.string(),
  old_price_minor: z.number(),
  new_price_minor: z.number(),
  changed: z.boolean(),
});

export function createCatalogPriceTools(deps: { repo: PriceChangesRepo }): ToolDefinition[] {
  const { repo } = deps;
  return [
    {
      key: "catalog.price_change",
      scope: "shop",
      riskClass: "sensitive",
      limits: [],
      idempotency: "run_and_call_index",
      requiredPermission: "catalog.write",
      description:
        "Propose a new price for one variant (a whole number in minor units of the shop currency, for example 220000 for 2,200.00). A person must approve it before anything changes. You only propose.",
      inputSchema: priceIn,
      outputSchema: priceOut,
      summarize: (input) => {
        const i = priceIn.parse(input);
        return `Change the price of variant ${i.variant_id} to ${i.new_price_minor} (minor units of the shop currency)`;
      },
      execute: async (ctx) => {
        try {
          const r = await repo.apply(ctx.q, {
            effectKey: ctx.effectKey,
            agentId: ctx.agentId,
            runId: ctx.runId,
          });
          return {
            variant_id: r.variantId,
            old_price_minor: r.oldPriceMinor,
            new_price_minor: r.newPriceMinor,
            changed: r.changed,
          };
        } catch (err) {
          throw priceChangeFailure(err);
        }
      },
    },
  ];
}

/** Registers the tool. Called once at startup of the worker. */
export function registerCatalogPriceTools(
  registry: ToolRegistry,
  repo: PriceChangesRepo = pgPriceChangesRepo,
): void {
  for (const tool of createCatalogPriceTools({ repo })) registry.register(tool);
}
