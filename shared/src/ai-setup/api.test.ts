import { describe, expect, it } from "vitest";
import { ASSISTANT_TOOL_CATALOG, ASSISTANT_TOOL_KEYS, assistantSetupSchema, setAssistantRequestSchema, setToolGrantRequestSchema } from "./api.js";

describe("assistant set-up contract (phase 125)", () => {
  it("the catalog has unique dotted keys, no forbidden class and no tool above level 1 yet", () => {
    expect(new Set(ASSISTANT_TOOL_KEYS).size).toBe(ASSISTANT_TOOL_CATALOG.length);
    for (const t of ASSISTANT_TOOL_CATALOG) {
      expect(t.key).toMatch(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
      expect(["read", "draft"]).toContain(t.risk_class);
    }
  });
  it("the agent request takes a status and level 0 or 1 only, and nothing else", () => {
    expect(setAssistantRequestSchema.safeParse({ status: "active", autonomy_level: 1 }).success).toBe(true);
    expect(setAssistantRequestSchema.safeParse({ status: "paused", autonomy_level: 0 }).success).toBe(true);
    for (const bad of [{ status: "active", autonomy_level: 2 }, { status: "active", autonomy_level: 3 }, { status: "on", autonomy_level: 1 }, { status: "active" }, { autonomy_level: 1 },
      { status: "active", autonomy_level: 1, kind: "customer_chat" }, { status: "active", autonomy_level: 1, shop_id: "x" }, { status: "active", autonomy_level: 1, config_version: 9 }]) {
      expect(setAssistantRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
  it("a grant request is exactly { enabled }: no limits, no agent, no person", () => {
    expect(setToolGrantRequestSchema.safeParse({ enabled: true }).success).toBe(true);
    for (const bad of [{}, { enabled: "yes" }, { enabled: true, limits: {} }, { enabled: true, granted_by: "x" }, { enabled: true, agent_id: "x" }]) expect(setToolGrantRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
  it("the answer holds no free text of a person", () => {
    const ok = { assistant: { status: "active", autonomy_level: 1, config_version: 2 }, tools: [{ key: "shop.sales_summary", risk_class: "read", required_permission: "orders.read", min_autonomy: 0, enabled: true, usable: true }] };
    expect(assistantSetupSchema.safeParse(ok).success).toBe(true);
    expect(assistantSetupSchema.safeParse({ ...ok, assistant: null }).success).toBe(true);
    expect(assistantSetupSchema.safeParse({ ...ok, assistant: { ...ok.assistant, status: "x" } }).success).toBe(false);
  });
});
