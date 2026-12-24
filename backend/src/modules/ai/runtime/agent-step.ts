import { z } from "zod";
import { defineOutputSchema } from "../prompts/output.js";
import { TOOL_KEY } from "../tools/registry.js";

/**
 * Phase 33A-3b-2: the answer format of ONE agent step, `agent_step_v1` (docs/05 section 7.1d). The CODE owns it; a prompt version stores only
 * the key. Four fields, all always present (the strict subset every provider accepts, item 255):
 *   kind        `final`: the agent is done and `text` is what the person gets. `tool`: the agent asks for ONE tool call.
 *   text        the answer for the person (final) or a short note (tool). Never a number the backend did not give: 33A-3c checks the text.
 *   tool        the tool key (tool) or an empty string (final).
 *   input_json  the tool input as the TEXT of a JSON object (tool) or an empty string (final). A provider schema cannot hold the free shape
 *               of every tool's input, so it travels as text; the executor then checks it against the tool's own strict schema.
 * One call per answer on purpose: effects happen one at a time, each answer can be judged by a plain evaluation case, and the loop's
 * calls-per-answer bound stays a ceiling the port never needs.
 */
export const AGENT_STEP_TASK = "agent_step";
export const AGENT_STEP_ROUTE = "agent_step";
export const AGENT_STEP_KEY = "agent_step_v1";
export const AGENT_STEP_MAX_OUTPUT_TOKENS = 700;
export const MAX_STEP_TEXT_CHARS = 1000;
export const MAX_TOOL_INPUT_CHARS = 2000;

/** The tool input as a value, or `undefined` when the text is not the text of a plain JSON object (an array, a number or null are refused). */
export function parseToolInput(text: string): Record<string, unknown> | undefined {
  try {
    const v: unknown = JSON.parse(text);
    return v !== null && typeof v === "object" && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

export const agentStepSchema = z
  .object({
    kind: z.enum(["final", "tool"]),
    text: z.string().max(MAX_STEP_TEXT_CHARS),
    tool: z.string().max(80),
    input_json: z.string().max(MAX_TOOL_INPUT_CHARS),
  })
  .strict()
  .superRefine((v, ctx) => {
    const bad = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    if (v.kind === "final") {
      if (v.text.trim().length === 0) bad("text", "a final answer needs text");
      if (v.tool !== "") bad("tool", "a final answer names no tool");
      if (v.input_json !== "") bad("input_json", "a final answer has no tool input");
      return;
    }
    if (!TOOL_KEY.test(v.tool)) bad("tool", "not a tool key");
    if (parseToolInput(v.input_json) === undefined)
      bad("input_json", "the tool input must be the text of a JSON object");
  });
export type AgentStepAnswer = z.infer<typeof agentStepSchema>;

// Strict provider schema: every key required, nothing extra.
const jsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "text", "tool", "input_json"],
  properties: {
    kind: { type: "string", enum: ["final", "tool"] },
    text: { type: "string" },
    tool: { type: "string" },
    input_json: { type: "string" },
  },
} as const;

export const AGENT_STEP_OUTPUT = defineOutputSchema<AgentStepAnswer>({
  key: AGENT_STEP_KEY,
  schemaName: "agent_step",
  jsonSchema: jsonSchema as unknown as Record<string, unknown>,
  validator: agentStepSchema,
});
