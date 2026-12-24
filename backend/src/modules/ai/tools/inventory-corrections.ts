import { z } from "zod";
import type { Queryable } from "../../../db/pool.js";
import { ToolFailure } from "./executor.js";
import type { ToolDefinition, ToolRegistry } from "./registry.js";

/**
 * Phase 138 (old name 39B, part 9): the STOCK COUNT CORRECTION tool of the merchant assistant (docs/05 section 8.3, bounded write, level 2).
 * `inventory.count_correct` sets the stock on hand of ONE variant to the quantity the assistant counted, with a note (1 to 200 characters), but only when the change (up or down) is no bigger than the limit
 * of the grant, `max_units_per_correction` (set by a person with ai.manage; a missing or bad limit refuses the call). It writes one ledger row (reason adjustment, source ai) in the same transaction, never goes
 * below what is reserved, and never touches reservations, orders, prices, products or variants. An archived variant and a variant tracked by serial or batch are refused (a person does those). The database
 * function of migration 56 does all of it; the same run correcting the same variant twice is one correction. A refused call leaves no trace except the tool call record.
 * Phase 139: a shop can grant it (catalog of the set-up, units limit `max_units_per_correction`, level 2); both set-up screens have the units box. The worker registers it.
 */
export const COUNT_CORRECT_LIMITS = ["max_units_per_correction"] as const;

export interface InventoryCorrectionsRepo {
  correct(
    q: Queryable,
    i: {
      variantId: string;
      counted: number;
      note: string;
      maxUnits: number;
      agentId: string;
      runId: string;
    },
  ): Promise<{ movementId: string | null; delta: number; onHandAfter: number; created: boolean }>;
}

export const pgInventoryCorrectionsRepo: InventoryCorrectionsRepo = {
  async correct(q, i) {
    const { rows } = await q.query<{
      movement_id: string | null;
      delta: string;
      on_hand_after: string;
      created: boolean;
    }>(
      "select movement_id, delta, on_hand_after, created from private.ai_count_correct($1, $2, $3, $4, $5, $6)",
      [i.variantId, i.counted, i.note, i.maxUnits, i.agentId, i.runId],
    );
    const r = rows[0];
    if (!r) throw new ToolFailure("no_correction");
    return {
      movementId: r.movement_id,
      delta: Number(r.delta),
      onHandAfter: Number(r.on_hand_after),
      created: r.created,
    };
  },
};

/** The refusals of migration 56 as short reasons a person can read in the call record; anything else is a plain tool error. */
export function correctionFailure(err: unknown): ToolFailure | unknown {
  const code =
    typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  switch (code) {
    case "P0002":
      return new ToolFailure("variant_not_found");
    case "CD137":
      return new ToolFailure("agent_or_run_not_of_shop");
    case "CD139":
      return new ToolFailure("variant_archived");
    case "CD140":
      return new ToolFailure("change_above_limit");
    case "CD141":
      return new ToolFailure("below_reserved");
    case "CD142":
      return new ToolFailure("tracked_variant");
    case "22023":
      return new ToolFailure("limit_or_count_invalid");
    case "23514":
      return new ToolFailure("fraction_or_note_invalid");
    default:
      return err;
  }
}

/** Up to 4 decimals like the stock itself; 0 is allowed (a count of nothing on the shelf). */
const countedQuantity = z
  .number()
  .min(0)
  .max(1_000_000_000)
  .refine((n) => Math.abs(n * 10000 - Math.round(n * 10000)) < 1e-6, "at most 4 decimals");
const correctIn = z
  .object({
    variant_id: z.string().uuid(),
    counted_quantity: countedQuantity,
    note: z.string().trim().min(1).max(200),
  })
  .strict();
const correctOut = z.object({
  movement_id: z.string().nullable(),
  delta: z.number(),
  on_hand_after: z.number(),
  created: z.boolean(),
});

export function createInventoryCorrectionTools(deps: {
  repo: InventoryCorrectionsRepo;
}): ToolDefinition[] {
  const { repo } = deps;
  return [
    {
      key: "inventory.count_correct",
      scope: "shop",
      riskClass: "bounded_write",
      limits: COUNT_CORRECT_LIMITS,
      idempotency: "run_and_call_index",
      requiredPermission: "inventory.adjust",
      description:
        "Set the stock on hand of one variant to the quantity you counted, with a short note (up to 200 characters). The change cannot be bigger than the limit the shop set, cannot go below what orders hold, and is recorded in the stock history.",
      inputSchema: correctIn,
      outputSchema: correctOut,
      execute: async (ctx, input) => {
        const i = correctIn.parse(input);
        const max = ctx.limits["max_units_per_correction"];
        if (typeof max !== "number" || !Number.isInteger(max) || max < 1)
          throw new ToolFailure("limit_not_set");
        try {
          const r = await repo.correct(ctx.q, {
            variantId: i.variant_id,
            counted: i.counted_quantity,
            note: i.note,
            maxUnits: max,
            agentId: ctx.agentId,
            runId: ctx.runId,
          });
          return {
            movement_id: r.movementId,
            delta: r.delta,
            on_hand_after: r.onHandAfter,
            created: r.created,
          };
        } catch (err) {
          throw correctionFailure(err);
        }
      },
    },
  ];
}

/** Registers the tool. Called once at startup of the worker. */
export function registerInventoryCorrectionTools(
  registry: ToolRegistry,
  repo: InventoryCorrectionsRepo = pgInventoryCorrectionsRepo,
): void {
  for (const tool of createInventoryCorrectionTools({ repo })) registry.register(tool);
}
