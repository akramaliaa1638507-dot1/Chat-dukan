import { describe, expect, it } from "vitest";
import {
  ASSISTANT_TOOL_CATALOG,
  limitCeilingOf,
  parseCountText,
  ASSISTANT_TOOL_KEYS,
  ASSISTANT_TOOL_LIMITS,
  assistantSetupSchema,
  limitNamesOf,
  setAssistantRequestSchema,
  setToolGrantRequestSchema,
} from "./api.js";

describe("assistant set-up contract (phase 125)", () => {
  it("the catalog has unique dotted keys, no forbidden class, a bounded tool names its limits and a sensitive tool has none", () => {
    expect(new Set(ASSISTANT_TOOL_KEYS).size).toBe(ASSISTANT_TOOL_CATALOG.length);
    for (const t of ASSISTANT_TOOL_CATALOG) {
      expect(t.key).toMatch(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
      expect(["read", "draft", "bounded_write", "sensitive"]).toContain(t.risk_class);
      expect(limitNamesOf(t.key).length > 0, t.key).toBe(t.risk_class === "bounded_write");
    }
    expect(Object.keys(ASSISTANT_TOOL_LIMITS).every((k) => ASSISTANT_TOOL_KEYS.includes(k))).toBe(
      true,
    );
  });
  it("the agent request takes a status and level 0, 1 or 2 only, and nothing else", () => {
    expect(
      setAssistantRequestSchema.safeParse({ status: "active", autonomy_level: 1 }).success,
    ).toBe(true);
    expect(
      setAssistantRequestSchema.safeParse({ status: "paused", autonomy_level: 0 }).success,
    ).toBe(true);
    expect(
      setAssistantRequestSchema.safeParse({ status: "active", autonomy_level: 2 }).success,
    ).toBe(true);
    expect(
      setAssistantRequestSchema.safeParse({ status: "active", autonomy_level: 3 }).success,
    ).toBe(true);
    for (const bad of [
      { status: "active", autonomy_level: 4 },
      { status: "active", autonomy_level: -1 },
      { status: "on", autonomy_level: 1 },
      { status: "active" },
      { autonomy_level: 1 },
      { status: "active", autonomy_level: 1, kind: "customer_chat" },
      { status: "active", autonomy_level: 1, shop_id: "x" },
      { status: "active", autonomy_level: 1, config_version: 9 },
    ]) {
      expect(setAssistantRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
  it("a grant request is { enabled } plus, for a bounded tool, max_amount_minor from 1 to 10^12: no other limit, no agent, no person", () => {
    expect(setToolGrantRequestSchema.safeParse({ enabled: true }).success).toBe(true);
    expect(
      setToolGrantRequestSchema.safeParse({ enabled: true, limits: { max_amount_minor: 50000 } })
        .success,
    ).toBe(true);
    expect(
      setToolGrantRequestSchema.safeParse({ enabled: true, limits: { max_notes_per_day: 20 } })
        .success,
    ).toBe(true);
    expect(
      setToolGrantRequestSchema.safeParse({ enabled: true, limits: { max_handoffs_per_day: 10 } })
        .success,
    ).toBe(true);
    expect(
      setToolGrantRequestSchema.safeParse({
        enabled: true,
        limits: { max_units_per_correction: 1_000_000 },
      }).success,
    ).toBe(true);
    expect(
      setToolGrantRequestSchema.safeParse({ enabled: true, limits: { max_followups_per_day: 10 } })
        .success,
    ).toBe(true);
    for (const bad of [0, 1.5, 1001, "5"])
      expect(
        setToolGrantRequestSchema.safeParse({
          enabled: true,
          limits: { max_followups_per_day: bad },
        }).success,
        String(bad),
      ).toBe(false);
    for (const bad of [0, 1.5, 1_000_001, "5"])
      expect(
        setToolGrantRequestSchema.safeParse({
          enabled: true,
          limits: { max_units_per_correction: bad },
        }).success,
        String(bad),
      ).toBe(false);
    for (const bad of [0, 1.5, 1001, "5"])
      expect(
        setToolGrantRequestSchema.safeParse({
          enabled: true,
          limits: { max_handoffs_per_day: bad },
        }).success,
        String(bad),
      ).toBe(false);
    for (const bad of [0, 1.5, 1001, "5"])
      expect(
        setToolGrantRequestSchema.safeParse({ enabled: true, limits: { max_notes_per_day: bad } })
          .success,
        String(bad),
      ).toBe(false);
    expect(
      setToolGrantRequestSchema.safeParse({
        enabled: true,
        limits: { max_notes_per_day: 5, max_amount_minor: 5 },
      }).success,
    ).toBe(false);
    for (const bad of [
      {},
      { enabled: "yes" },
      { enabled: true, limits: {} },
      { enabled: true, limits: { max_amount_minor: 0 } },
      { enabled: true, limits: { max_amount_minor: 1.5 } },
      { enabled: true, limits: { max_amount_minor: 1e13 } },
      { enabled: true, limits: { max_amount_minor: 5, other: 1 } },
      { enabled: true, granted_by: "x" },
      { enabled: true, agent_id: "x" },
    ])
      expect(setToolGrantRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
  it("the answer holds no free text of a person", () => {
    const ok = {
      currency: "PKR",
      assistant: { status: "active", autonomy_level: 1, config_version: 2 },
      tools: [
        {
          key: "shop.sales_summary",
          risk_class: "read",
          required_permission: "orders.read",
          min_autonomy: 0,
          limit_names: [],
          limits: {},
          enabled: true,
          usable: true,
        },
      ],
    };
    expect(assistantSetupSchema.safeParse(ok).success).toBe(true);
    expect(assistantSetupSchema.safeParse({ ...ok, assistant: null }).success).toBe(true);
    expect(
      assistantSetupSchema.safeParse({ ...ok, assistant: { ...ok.assistant, status: "x" } })
        .success,
    ).toBe(false);
  });
});

describe("parseCountText (phase 135)", () => {
  it("accepts whole numbers from 1 to 1000 and nothing else", () => {
    expect(parseCountText("20")).toBe(20);
    expect(parseCountText(" 1000 ")).toBe(1000);
    for (const bad of ["", "0", "1001", "1.5", "-3", "2,000", "ten", "1e2", "٢٠"])
      expect(parseCountText(bad), bad).toBeNull();
    expect(parseCountText("1001", limitCeilingOf("max_units_per_correction"))).toBe(1001);
    expect(parseCountText("1000000", limitCeilingOf("max_units_per_correction"))).toBe(1_000_000);
    expect(parseCountText("1000001", limitCeilingOf("max_units_per_correction"))).toBeNull();
    expect(limitCeilingOf("max_notes_per_day")).toBe(1000);
  });
});
