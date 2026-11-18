import { FORBIDDEN_TOOL_KEYS, PERMISSIONS, PLATFORM_PERMISSIONS } from "@chatdukan/shared";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  type ToolDefinition,
  ToolRegistry,
  ToolRegistryError,
  toolRegistry,
  validateToolDefinition,
} from "./registry.js";
import { fakeTool } from "./test-tool.js";

describe("validateToolDefinition", () => {
  it("accepts a good tool of every class", () => {
    expect(() => validateToolDefinition(fakeTool())).not.toThrow();
    expect(() =>
      validateToolDefinition(
        fakeTool({
          key: "shop.draft_reply",
          riskClass: "draft",
          idempotency: "run_and_call_index",
        }),
      ),
    ).not.toThrow();
    expect(() =>
      validateToolDefinition(
        fakeTool({
          key: "shop.add_note",
          riskClass: "bounded_write",
          limits: ["max_notes_per_day"],
          idempotency: "run_and_call_index",
        }),
      ),
    ).not.toThrow();
    expect(() =>
      validateToolDefinition(
        fakeTool({
          key: "shop.apply_discount",
          riskClass: "sensitive",
          idempotency: "run_and_call_index",
        }),
      ),
    ).not.toThrow();
    expect(() =>
      validateToolDefinition(
        fakeTool({
          key: "platform.ai_cost_report",
          scope: "platform",
          requiredPermission: "platform_ai.use",
        }),
      ),
    ).not.toThrow();
  });

  const bad: [string, Partial<ToolDefinition>][] = [
    ["a key without a dot", { key: "salessummary" }],
    ["an upper case key", { key: "Shop.sales" }],
    ["a key that is too long", { key: `shop.${"a".repeat(80)}` }],
    ["risk class forbidden", { riskClass: "forbidden" }],
    ["an unknown risk class", { riskClass: "wild" as never }],
    ["a scope that is neither", { scope: "tenant" as never }],
    [
      "an input schema that accepts unknown fields",
      { inputSchema: z.object({ days: z.number().optional() }) },
    ],
    ["an input schema that is not an object", { inputSchema: z.string() }],
    ["a missing output schema", { outputSchema: undefined as never }],
    ["a platform permission on a shop tool", { requiredPermission: "platform_ai.use" }],
    [
      "a shop permission on a platform tool",
      { scope: "platform", requiredPermission: "orders.read" },
    ],
    ["an invented permission", { requiredPermission: "orders.destroy" }],
    [
      "bounded_write without limits",
      { riskClass: "bounded_write", idempotency: "run_and_call_index" },
    ],
    ["limits on a read tool", { limits: ["x"] }],
    [
      "a write tool without an idempotency rule",
      { riskClass: "draft", idempotency: "none_read_only" },
    ],
    ["a read tool with an idempotency key", { idempotency: "run_and_call_index" }],
  ];
  for (const [name, over] of bad) {
    it(`refuses ${name}`, () => {
      expect(() => validateToolDefinition(fakeTool(over))).toThrow(ToolRegistryError);
    });
  }

  it("refuses every forbidden key, whatever else is right", () => {
    for (const key of FORBIDDEN_TOOL_KEYS) {
      expect(() => validateToolDefinition(fakeTool({ key })), key).toThrow(ToolRegistryError);
    }
  });
});

describe("ToolRegistry", () => {
  it("registers, finds and lists tools, and refuses a duplicate", () => {
    const r = new ToolRegistry();
    r.register(fakeTool());
    expect(r.get("shop.sales_summary")?.riskClass).toBe("read");
    expect(r.get("shop.other")).toBeUndefined();
    expect(r.list()).toHaveLength(1);
    expect(() => r.register(fakeTool())).toThrow(ToolRegistryError);
  });

  it("does not register a broken tool", () => {
    const r = new ToolRegistry();
    expect(() => r.register(fakeTool({ requiredPermission: "nope.nope" }))).toThrow();
    expect(r.list()).toHaveLength(0);
  });
});

describe("the real registry (CI rule, docs/05 section 6)", () => {
  it("every registered tool is valid, and none is on the forbidden list", () => {
    for (const t of toolRegistry.list()) {
      expect(() => validateToolDefinition(t), t.key).not.toThrow();
      expect((FORBIDDEN_TOOL_KEYS as readonly string[]).includes(t.key), t.key).toBe(false);
    }
  });
  it("is empty in phase 8A (tools arrive with 33A and later)", () => {
    expect(toolRegistry.list()).toHaveLength(0);
  });
});

describe("vocabulary", () => {
  it("forbidden keys are unique and never collide with shop or platform permission names", () => {
    expect(new Set(FORBIDDEN_TOOL_KEYS).size).toBe(FORBIDDEN_TOOL_KEYS.length);
    for (const k of FORBIDDEN_TOOL_KEYS) {
      expect((PERMISSIONS as readonly string[]).includes(k), k).toBe(false);
      expect((PLATFORM_PERMISSIONS as readonly string[]).includes(k), k).toBe(false);
    }
  });
});
