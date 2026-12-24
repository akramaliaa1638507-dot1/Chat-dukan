import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 100: text checks over the order module. They fail when a price, a status or a person can come from a request, when SQL leaves the repo,
// when stock or events are touched before the acceptance phase, or when an order change is not audited.
const dir = new URL("./", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.includes(".test"));
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (f: string): string => strip(readFileSync(new URL(f, dir), "utf8"));

describe("order module", () => {
  it("only repo.ts runs SQL; the service and schemas never see the database directly", () => {
    for (const f of files.filter((x) => x !== "repo.ts"))
      expect(read(f), f).not.toMatch(/\.query\(|public\.|private\./);
  });
  it("the request cannot carry a price, a total, a status, a version of its own making, a placer or a person", () => {
    const s = read("schemas.ts");
    expect(s).not.toMatch(
      /unitPrice|totalMinor|subtotal|status|placedBy|userId|approved|taxMinor|orderNumber/,
    );
    expect(s.match(/\.strict\(\)/g)?.length).toBe(3);
  });
  it("prices come from the catalog through priceOrder, in both the draft and the submit", () => {
    const s = read("service.ts");
    expect((s.match(/priceOrder\(/g) ?? []).length).toBe(2);
    expect(s).toContain("repo.variants(");
  });
  it("every write of the service is in a shop transaction by the verified person, with an audit row", () => {
    const s = read("service.ts");
    expect(s).toContain("tx.inShopTx(userId, shopId, fn)");
    expect(s).not.toMatch(/inJobTx|inAgentTx|inUserTx/);
    expect((s.match(/writeAudit\(/g) ?? []).length).toBe(2);
    expect(s).toContain('action: "order.create"');
    expect(s).toContain('action: "order.submit"');
  });
  it("the service decides the move with the shared state machine, and only the draft can be submitted", () => {
    const s = read("service.ts");
    expect(s).toContain(
      'checkTransition({ from: "draft", to: "awaiting_confirmation", actor: "system" })',
    );
    expect(read("repo.ts")).toContain("and version = $3 and status = 'draft'");
  });
  it("nothing here holds stock, writes events or sets the approval (the acceptance is the next phase)", () => {
    // acceptance.ts and fulfilment.ts came later and are the two places that may do this.
    for (const f of files.filter(
      (x) =>
        x !== "acceptance.ts" &&
        x !== "fulfilment.ts" &&
        x !== "index.ts" &&
        x !== "repo.ts" &&
        x !== "events.ts",
    ))
      expect(read(f), f).not.toMatch(
        /reserve\(|release\(|StockOps|outbox|enqueue|approved_by|approved_at|set status = 'accepted'/i,
      );
  });
  it("the audit rows keep the order number, the total and the number of lines, never the address or the customer", () => {
    const s = read("service.ts");
    const audits = s.match(/writeAudit\(q, \{[\s\S]*?\}\);/g) ?? [];
    expect(audits).toHaveLength(2);
    for (const a of audits)
      expect(a).not.toMatch(/shippingAddress|customerSnapshot|phone|name:|line1/);
  });
});
