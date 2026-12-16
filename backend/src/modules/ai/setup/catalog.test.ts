import { describe, expect, it } from "vitest";
import { ASSISTANT_TOOL_CATALOG } from "@chatdukan/shared";
import { registerInsightTools } from "../tools/insights.js";
import { registerRefundRecommendationTools } from "../tools/refund-recommendations.js";
import { registerRefundRequestTools } from "../tools/refund-requests.js";
import { ToolRegistry } from "../tools/registry.js";

// Phase 125: the hand-written catalog of grantable tools (shared) must be exactly what the worker registers (worker.ts): same keys, risk classes and permissions.
describe("the grantable tool catalog matches the registered tools", () => {
  const registry = new ToolRegistry();
  registerInsightTools(registry);
  registerRefundRecommendationTools(registry);
  registerRefundRequestTools(registry);
  it("same keys: every registered read or draft tool is grantable, and a bounded write tool is not yet (phase 131 adds level 2 and limits to the set-up)", () => {
    const grantable = registry.list().filter((t) => t.riskClass === "read" || t.riskClass === "draft").map((t) => t.key).sort();
    expect(grantable).toEqual(ASSISTANT_TOOL_CATALOG.map((t) => t.key).sort());
    expect(registry.list().filter((t) => t.riskClass === "bounded_write").map((t) => t.key)).toEqual(["refund.request_create"]);
  });
  it("same risk class and same permission for every tool", () => {
    for (const c of ASSISTANT_TOOL_CATALOG) {
      const t = registry.get(c.key);
      expect(t?.riskClass, c.key).toBe(c.risk_class);
      expect(t?.requiredPermission, c.key).toBe(c.required_permission);
      expect(t?.scope, c.key).toBe("shop");
    }
  });
});
