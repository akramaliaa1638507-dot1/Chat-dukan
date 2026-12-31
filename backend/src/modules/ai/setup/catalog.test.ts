import { describe, expect, it } from "vitest";
import { ASSISTANT_TOOL_CATALOG, limitNamesOf } from "@chatdukan/shared";
import { registerInsightTools } from "../tools/insights.js";
import { registerRefundRecommendationTools } from "../tools/refund-recommendations.js";
import { registerCatalogPriceTools } from "../tools/catalog-prices.js";
import { registerConversationHandoffTools } from "../tools/conversation-handoffs.js";
import { registerFollowupTools } from "../tools/followup-tasks.js";
import { registerInventoryCorrectionTools } from "../tools/inventory-corrections.js";
import { registerConversationNoteTools } from "../tools/conversation-notes.js";
import { registerRefundRequestTools } from "../tools/refund-requests.js";
import { registerCashflowTools } from "../tools/cashflow.js";
import { ToolRegistry } from "../tools/registry.js";

// Phase 125: the hand-written catalog of grantable tools (shared) must be exactly what the worker registers (worker.ts): same keys, risk classes and permissions.
describe("the grantable tool catalog matches the registered tools", () => {
  const registry = new ToolRegistry();
  registerInsightTools(registry);
  registerCashflowTools(registry);
  registerRefundRecommendationTools(registry);
  registerRefundRequestTools(registry);
  registerConversationNoteTools(registry);
  registerConversationHandoffTools(registry);
  registerInventoryCorrectionTools(registry);
  registerFollowupTools(registry);
  registerCatalogPriceTools(registry);
  it("same keys: every registered read, draft, bounded write or sensitive tool is grantable (phase 131: level 2 and limits; phase 145: level 3)", () => {
    const grantable = registry.list().filter((t) => t.riskClass === "read" || t.riskClass === "draft" || t.riskClass === "bounded_write" || t.riskClass === "sensitive").map((t) => t.key).sort();
    expect(grantable).toEqual(ASSISTANT_TOOL_CATALOG.map((t) => t.key).sort());
  });
  it("the limit names of the catalog are the ones each tool declares", () => {
    for (const c of ASSISTANT_TOOL_CATALOG) expect([...limitNamesOf(c.key)], c.key).toEqual([...(registry.get(c.key)?.limits ?? [])]);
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
