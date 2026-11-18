import { describe, expect, it } from "vitest";
import { evaluateToolAccess } from "./access.js";
import type { AgentState, Principal } from "./access.js";
import { ToolRegistry } from "./registry.js";
import { fakeTool } from "./test-tool.js";
import { z } from "zod";

const SHOP = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

const registry = new ToolRegistry();
registry.register(fakeTool({ key: "shop.sales_summary", riskClass: "read" }));
registry.register(
  fakeTool({
    key: "shop.draft_reply",
    riskClass: "draft",
    idempotency: "run_and_call_index",
    requiredPermission: "messages.send",
  }),
);
registry.register(
  fakeTool({
    key: "shop.add_note",
    riskClass: "bounded_write",
    limits: ["max_notes"],
    idempotency: "run_and_call_index",
    requiredPermission: "conversations.read",
  }),
);
registry.register(
  fakeTool({
    key: "shop.apply_discount",
    riskClass: "sensitive",
    idempotency: "run_and_call_index",
    requiredPermission: "orders.approve",
  }),
);
registry.register(
  fakeTool({
    key: "platform.ai_cost_report",
    scope: "platform",
    requiredPermission: "platform_ai.use",
    outputSchema: z.object({}),
  }),
);

const agent = (over: Partial<AgentState> = {}): AgentState => ({
  scope: "shop",
  shopId: SHOP,
  kind: "merchant_assistant",
  status: "active",
  autonomyLevel: 1,
  ...over,
});
const human = (...permissions: string[]): Principal => ({ kind: "human", permissions });

function ask(over: Partial<Parameters<typeof evaluateToolAccess>[0]> & { toolKey: string }) {
  return evaluateToolAccess({
    registry,
    agent: agent(),
    runShopId: SHOP,
    grant: { enabled: true },
    blocked: false,
    principal: human("orders.read", "messages.send", "conversations.read", "orders.approve"),
    ...over,
  });
}

describe("evaluateToolAccess", () => {
  it("allows a granted read tool for a human who may read orders", () => {
    expect(ask({ toolKey: "shop.sales_summary" })).toEqual({ allowed: true, mode: "execute" });
  });

  it("refuses forbidden and unregistered tools, even with a grant", () => {
    expect(ask({ toolKey: "refund.approve" })).toEqual({
      allowed: false,
      reason: "forbidden_tool",
    });
    expect(ask({ toolKey: "shop.nothing_here" })).toEqual({
      allowed: false,
      reason: "tool_not_registered",
    });
  });

  it("needs an enabled grant", () => {
    expect(ask({ toolKey: "shop.sales_summary", grant: null })).toEqual({
      allowed: false,
      reason: "no_grant",
    });
    expect(ask({ toolKey: "shop.sales_summary", grant: { enabled: false } })).toEqual({
      allowed: false,
      reason: "grant_disabled",
    });
  });

  it("needs an active agent and no kill switch", () => {
    for (const status of ["paused", "disabled"] as const) {
      expect(ask({ toolKey: "shop.sales_summary", agent: agent({ status }) })).toEqual({
        allowed: false,
        reason: "agent_not_active",
      });
    }
    expect(ask({ toolKey: "shop.sales_summary", blocked: true })).toEqual({
      allowed: false,
      reason: "kill_switch",
    });
  });

  it("respects the autonomy level of the agent", () => {
    expect(ask({ toolKey: "shop.draft_reply", agent: agent({ autonomyLevel: 0 }) })).toEqual({
      allowed: false,
      reason: "autonomy_too_low",
    });
    expect(ask({ toolKey: "shop.draft_reply", agent: agent({ autonomyLevel: 1 }) })).toEqual({
      allowed: true,
      mode: "execute",
    });
    expect(ask({ toolKey: "shop.add_note", agent: agent({ autonomyLevel: 1 }) })).toEqual({
      allowed: false,
      reason: "autonomy_too_low",
    });
    expect(ask({ toolKey: "shop.add_note", agent: agent({ autonomyLevel: 2 }) })).toEqual({
      allowed: true,
      mode: "execute",
    });
  });

  it("a sensitive tool only ever becomes a proposal, and only at level 3", () => {
    expect(ask({ toolKey: "shop.apply_discount", agent: agent({ autonomyLevel: 2 }) })).toEqual({
      allowed: false,
      reason: "autonomy_too_low",
    });
    expect(ask({ toolKey: "shop.apply_discount", agent: agent({ autonomyLevel: 3 }) })).toEqual({
      allowed: true,
      mode: "propose",
    });
  });

  it("the human's own permission is part of the intersection", () => {
    expect(ask({ toolKey: "shop.sales_summary", principal: human("messages.send") })).toEqual({
      allowed: false,
      reason: "human_lacks_permission",
    });
    expect(ask({ toolKey: "shop.sales_summary", principal: human() })).toEqual({
      allowed: false,
      reason: "human_lacks_permission",
    });
  });

  it("a scheduled run is read-only, whatever the agent's level", () => {
    const schedule: Principal = { kind: "schedule" };
    expect(
      ask({
        toolKey: "shop.sales_summary",
        principal: schedule,
        agent: agent({ autonomyLevel: 3 }),
      }),
    ).toEqual({ allowed: true, mode: "execute" });
    expect(
      ask({ toolKey: "shop.draft_reply", principal: schedule, agent: agent({ autonomyLevel: 3 }) }),
    ).toEqual({ allowed: false, reason: "autonomy_too_low" });
    expect(
      ask({ toolKey: "shop.add_note", principal: schedule, agent: agent({ autonomyLevel: 3 }) }),
    ).toEqual({ allowed: false, reason: "autonomy_too_low" });
  });

  it("scope never crosses: forged shop, forged scope, platform agent on a shop tool", () => {
    expect(ask({ toolKey: "shop.sales_summary", runShopId: OTHER })).toEqual({
      allowed: false,
      reason: "scope_mismatch",
    });
    expect(ask({ toolKey: "shop.sales_summary", agent: agent({ shopId: null }) })).toEqual({
      allowed: false,
      reason: "scope_mismatch",
    });
    expect(
      ask({
        toolKey: "shop.sales_summary",
        agent: agent({ scope: "platform", shopId: null, kind: "company_assistant" }),
        runShopId: null,
      }),
    ).toEqual({ allowed: false, reason: "scope_mismatch" });
    expect(
      ask({ toolKey: "platform.ai_cost_report", principal: human("platform_ai.use") }),
    ).toEqual({ allowed: false, reason: "scope_mismatch" });
    const company = agent({ scope: "platform", shopId: null, kind: "company_assistant" });
    expect(
      ask({
        toolKey: "platform.ai_cost_report",
        agent: company,
        runShopId: null,
        principal: human("platform_ai.use"),
      }),
    ).toEqual({ allowed: true, mode: "execute" });
    expect(
      ask({
        toolKey: "platform.ai_cost_report",
        agent: company,
        runShopId: SHOP,
        principal: human("platform_ai.use"),
      }),
    ).toEqual({ allowed: false, reason: "scope_mismatch" });
  });

  it("a customer may only reach the customer chat agent, and a human or schedule never does", () => {
    const customer: Principal = { kind: "customer" };
    const chat = agent({ kind: "customer_chat" });
    expect(ask({ toolKey: "shop.sales_summary", principal: customer, agent: chat })).toEqual({
      allowed: true,
      mode: "execute",
    });
    expect(ask({ toolKey: "shop.sales_summary", principal: customer })).toEqual({
      allowed: false,
      reason: "principal_not_allowed",
    });
    expect(ask({ toolKey: "shop.sales_summary", agent: chat })).toEqual({
      allowed: false,
      reason: "principal_not_allowed",
    });
    expect(
      ask({ toolKey: "shop.sales_summary", agent: chat, principal: { kind: "schedule" } }),
    ).toEqual({ allowed: false, reason: "principal_not_allowed" });
  });

  it("checks in a fixed order: the first failing rule is the reason", () => {
    expect(
      ask({
        toolKey: "shop.apply_discount",
        runShopId: OTHER,
        grant: null,
        blocked: true,
        agent: agent({ status: "disabled", autonomyLevel: 0 }),
        principal: human(),
      }),
    ).toEqual({ allowed: false, reason: "scope_mismatch" });
  });
});
