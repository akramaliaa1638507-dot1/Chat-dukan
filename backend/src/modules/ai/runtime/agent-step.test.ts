import { describe, expect, it } from "vitest";
import {
  AGENT_STEP_KEY,
  AGENT_STEP_OUTPUT,
  MAX_TOOL_INPUT_CHARS,
  agentStepSchema,
  parseToolInput,
} from "./agent-step.js";

// Phase 33A-3b-2: the answer format of one agent step.
const final = (over: Record<string, unknown> = {}) => ({
  kind: "final",
  text: "Sales were 42 orders.",
  tool: "",
  input_json: "",
  ...over,
});
const tool = (over: Record<string, unknown> = {}) => ({
  kind: "tool",
  text: "",
  tool: "shop.sales_summary",
  input_json: '{"days":7}',
  ...over,
});
const ok = (v: unknown) => agentStepSchema.safeParse(v).success;

describe("agent_step_v1: what is accepted", () => {
  it("a final answer and a tool call", () => {
    expect(ok(final())).toBe(true);
    expect(ok(tool())).toBe(true);
    expect(ok(tool({ input_json: "{}", text: "looking it up" }))).toBe(true);
  });
  it("the key and the provider schema match the validator", () => {
    expect(AGENT_STEP_KEY).toBe("agent_step_v1");
    expect(AGENT_STEP_OUTPUT.key).toBe("agent_step_v1");
    const s = AGENT_STEP_OUTPUT.jsonSchema as {
      required: string[];
      properties: Record<string, unknown>;
      additionalProperties: boolean;
    };
    expect(s.additionalProperties).toBe(false);
    expect(s.required).toEqual(["kind", "text", "tool", "input_json"]);
    expect(Object.keys(s.properties)).toEqual(s.required);
  });
});

describe("agent_step_v1: what is refused", () => {
  it("an unknown field, a missing field, another kind", () => {
    expect(ok({ ...final(), extra: 1 })).toBe(false);
    expect(ok({ kind: "final", text: "x", tool: "" })).toBe(false);
    expect(ok(final({ kind: "tools" }))).toBe(false);
  });
  it("a final answer with no text, or with a tool or an input", () => {
    expect(ok(final({ text: "   " }))).toBe(false);
    expect(ok(final({ tool: "shop.sales_summary" }))).toBe(false);
    expect(ok(final({ input_json: "{}" }))).toBe(false);
  });
  it("a tool call whose key is not a tool key", () => {
    for (const t of ["", "sales", "Shop.sales", "shop.", "shop.a b", "shop.x;drop"])
      expect(ok(tool({ tool: t }))).toBe(false);
  });
  it("a tool call whose input is not the text of a JSON object", () => {
    for (const j of ["", "not json", "[]", "[1]", "null", "7", '"x"', "{", "{'a':1}"])
      expect(ok(tool({ input_json: j }))).toBe(false);
  });
  it("texts over their limits", () => {
    expect(ok(final({ text: "x".repeat(1001) }))).toBe(false);
    expect(ok(tool({ input_json: JSON.stringify({ a: "x".repeat(MAX_TOOL_INPUT_CHARS) }) }))).toBe(
      false,
    );
  });
  it("a non string field", () => {
    expect(ok(tool({ input_json: { days: 7 } }))).toBe(false);
    expect(ok(final({ text: null }))).toBe(false);
  });
});

describe("parseToolInput", () => {
  it("returns a plain object and nothing else", () => {
    expect(parseToolInput('{"days":7}')).toEqual({ days: 7 });
    expect(parseToolInput("{}")).toEqual({});
    for (const j of ["[]", "null", "3", "true", "x", ""]) expect(parseToolInput(j)).toBeUndefined();
  });
});
