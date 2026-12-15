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
] as const;
export const ASSISTANT_TOOL_KEYS = ASSISTANT_TOOL_CATALOG.map((t) => t.key) as readonly string[];

/** Levels a shop may set today. Levels 2 and 3 (bounded and approved actions) arrive with the action phases; no tool needs them yet. */
export const SETTABLE_AUTONOMY_LEVELS = [0, 1] as const;

export const setAssistantRequestSchema = z.object({
  status: z.enum(AGENT_STATUSES),
  autonomy_level: z.union([z.literal(0), z.literal(1)]),
}).strict();
export type SetAssistantRequest = z.infer<typeof setAssistantRequestSchema>;

export const setToolGrantRequestSchema = z.object({ enabled: z.boolean() }).strict();

export const assistantSetupSchema = z.object({
  /** null until the shop sets the assistant up for the first time. */
  assistant: z.object({ status: z.enum(AGENT_STATUSES), autonomy_level: z.number().int().min(0).max(3), config_version: z.number().int().min(1) }).nullable(),
  tools: z.array(z.object({
    key: z.string(),
    risk_class: z.enum(RISK_CLASSES),
    required_permission: z.string(),
    /** The lowest autonomy level at which this tool may run. */
    min_autonomy: z.number().int().min(0).max(3),
    /** The shop granted it. */
    enabled: z.boolean(),
    /** Granted, the assistant is active and its autonomy level is high enough: the tool can really be used now. */
    usable: z.boolean(),
  })),
});
export type AssistantSetupResponse = z.infer<typeof assistantSetupSchema>;

/** Tools of the catalog with the autonomy each needs, for the service and the screens. */
export const catalogMinAutonomy = (riskClass: (typeof RISK_CLASSES)[number]): number => MIN_AUTONOMY[riskClass] ?? 99;
