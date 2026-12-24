import { z } from "zod";
import { AGENT_STATUSES, MIN_AUTONOMY, RISK_CLASSES } from "../ai.js";

/**
 * Phase 125 (old name 39A, part 4b): the shop's own set-up of its merchant assistant (`/v1/shops/:shopId/ai/assistant-setup`). A person with `ai.manage` switches the
 * assistant on or off, sets how far it may go (autonomy level 0 or 1 for now) and grants it the tools below, one by one. Strict snake case.
 * Nothing here lets the assistant change itself: the agent row, the autonomy level and the grants are written only by a person (a trigger of migration 6 enforces it).
 */

/**
 * The tools a shop may grant to its merchant assistant. This list is written by hand and a backend test compares it with the tools the worker really registers
 * (key, risk class, permission), so the two cannot drift. A key that is not here can never be granted through the API.
 */
export const ASSISTANT_TOOL_CATALOG = [
  { key: "shop.sales_summary", risk_class: "read", required_permission: "orders.read" },
  { key: "shop.payment_overview", risk_class: "read", required_permission: "payments.read" },
  { key: "shop.cod_cash_overview", risk_class: "read", required_permission: "delivery.read" },
  { key: "shop.refund_overview", risk_class: "read", required_permission: "payments.read" },
  { key: "shop.delivery_overview", risk_class: "read", required_permission: "delivery.read" },
  { key: "shop.refund_candidates", risk_class: "read", required_permission: "payments.read" },
  { key: "refund.recommend", risk_class: "draft", required_permission: "payments.read" },
  {
    key: "refund.request_create",
    risk_class: "bounded_write",
    required_permission: "refunds.approve",
  },
  {
    key: "conversation.note_add",
    risk_class: "bounded_write",
    required_permission: "conversations.read",
  },
  {
    key: "conversation.request_human",
    risk_class: "bounded_write",
    required_permission: "messages.send",
  },
  {
    key: "inventory.count_correct",
    risk_class: "bounded_write",
    required_permission: "inventory.adjust",
  },
  {
    key: "followup.create",
    risk_class: "bounded_write",
    required_permission: "conversations.read",
  },
  /** Phase 145: the first `sensitive` tool. It only PROPOSES; a person approves in the approval inbox. It has no limit (every change is approved) and needs level 3. */
  { key: "catalog.price_change", risk_class: "sensitive", required_permission: "catalog.write" },
] as const;
export const ASSISTANT_TOOL_KEYS = ASSISTANT_TOOL_CATALOG.map((t) => t.key) as readonly string[];

/**
 * Levels a shop may set (phase 131: level 2, bounded actions; phase 145: level 3, approved actions). A tool of level 2 runs only inside the limits its grant carries (below). A tool of level 3 is `sensitive`:
 * the assistant only PROPOSES, and a person approves each action in the approval inbox before it runs; it has no limit.
 */
export const SETTABLE_AUTONOMY_LEVELS = [0, 1, 2, 3] as const;

/**
 * Phase 131: the limit settings of each bounded tool. The names must be the ones the tool itself declares (`limits` of the tool definition); a backend test compares them.
 * A bounded tool cannot be granted without every one of its limits, and a tool without limits takes none.
 */
export const ASSISTANT_TOOL_LIMITS = {
  "refund.request_create": ["max_amount_minor"],
  "conversation.note_add": ["max_notes_per_day"],
  "conversation.request_human": ["max_handoffs_per_day"],
  "inventory.count_correct": ["max_units_per_correction"],
  "followup.create": ["max_followups_per_day"],
} as const satisfies Record<string, readonly string[]>;
export const limitNamesOf = (toolKey: string): readonly string[] =>
  (ASSISTANT_TOOL_LIMITS as Record<string, readonly string[]>)[toolKey] ?? [];
/** The most one refund request of the assistant may ask for, in minor units (1 to 10^12). A person chooses the number; there is no default. */
export const MAX_AMOUNT_MINOR_CEILING = 1_000_000_000_000;
/** Phase 135: the most notes the assistant may write in 24 hours (a whole number, 1 to 1000). A person chooses it; there is no default. */
export const MAX_NOTES_PER_DAY_CEILING = 1000;
/** Phase 139: the most units ONE stock count correction may add or remove (a whole number, 1 to 1,000,000). A person chooses it; there is no default. */
export const MAX_UNITS_PER_CORRECTION_CEILING = 1_000_000;
/** One limit per call: the money limit of the refund tool or the count limit of the note, handoff, stock correction or follow-up tool. The service checks that the name is one the tool declares. */
export const grantLimitsSchema = z.union([
  z.object({ max_amount_minor: z.number().int().min(1).max(MAX_AMOUNT_MINOR_CEILING) }).strict(),
  z.object({ max_notes_per_day: z.number().int().min(1).max(MAX_NOTES_PER_DAY_CEILING) }).strict(),
  /** Phase 137: the most times the assistant may ask for a person in 24 hours (a whole number, 1 to 1000, same ceiling and same typed text as the notes). */
  z
    .object({ max_handoffs_per_day: z.number().int().min(1).max(MAX_NOTES_PER_DAY_CEILING) })
    .strict(),
  z
    .object({
      max_units_per_correction: z.number().int().min(1).max(MAX_UNITS_PER_CORRECTION_CEILING),
    })
    .strict(),
  /** Phase 142: the most follow-up tasks the assistant may set in 24 hours (a whole number, 1 to 1000, same ceiling and typed text as the notes). */
  z
    .object({ max_followups_per_day: z.number().int().min(1).max(MAX_NOTES_PER_DAY_CEILING) })
    .strict(),
]);
/** The highest number a person may type for a count limit of this name (1,000,000 for units, 1000 for the per-day counts). */
export const limitCeilingOf = (name: string): number =>
  name === "max_units_per_correction"
    ? MAX_UNITS_PER_CORRECTION_CEILING
    : MAX_NOTES_PER_DAY_CEILING;
/** Text typed for a count limit: only digits, 1 up to `max` (1000 unless the limit says otherwise, see `limitCeilingOf`). Null when it is anything else. */
export function parseCountText(
  text: string,
  max: number = MAX_NOTES_PER_DAY_CEILING,
): number | null {
  const t = text.trim();
  if (!/^\d{1,7}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= max ? n : null;
}

export const setAssistantRequestSchema = z
  .object({
    status: z.enum(AGENT_STATUSES),
    autonomy_level: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  })
  .strict();
export type SetAssistantRequest = z.infer<typeof setAssistantRequestSchema>;

export const setToolGrantRequestSchema = z
  .object({ enabled: z.boolean(), limits: grantLimitsSchema.optional() })
  .strict();

export const assistantSetupSchema = z.object({
  /** The shop's currency (phase 132: the screen shows the refund limit in whole currency units). Null when the shop has none set. */
  currency: z.string().length(3).nullable(),
  /** null until the shop sets the assistant up for the first time. */
  assistant: z
    .object({
      status: z.enum(AGENT_STATUSES),
      autonomy_level: z.number().int().min(0).max(3),
      config_version: z.number().int().min(1),
    })
    .nullable(),
  tools: z.array(
    z.object({
      key: z.string(),
      risk_class: z.enum(RISK_CLASSES),
      required_permission: z.string(),
      /** The lowest autonomy level at which this tool may run. */
      min_autonomy: z.number().int().min(0).max(3),
      /** The shop granted it. */
      enabled: z.boolean(),
      /** The names of the limit settings this tool needs (empty for a tool without limits). */
      limit_names: z.array(z.string()),
      /** The limits the shop set (only names of `limit_names`; a name missing here is not set yet). */
      limits: z.record(z.string(), z.number().int()),
      /** Granted, with every limit set, the assistant is active and its autonomy level is high enough: the tool can really be used now. */
      usable: z.boolean(),
    }),
  ),
});
export type AssistantSetupResponse = z.infer<typeof assistantSetupSchema>;

/** Tools of the catalog with the autonomy each needs, for the service and the screens. */
export const catalogMinAutonomy = (riskClass: (typeof RISK_CLASSES)[number]): number =>
  MIN_AUTONOMY[riskClass] ?? 99;
