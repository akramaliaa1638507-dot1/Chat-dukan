import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), "utf8");
const route = read("../../../routes/ai-limits.ts");
const service = read("./service.ts");
const repo = read("./repo.ts");

describe("ai limits guards (phase 33-1)", () => {
  it("all five routes need ai.manage and nothing else", () => {
    expect([...route.matchAll(/router\.(get|put|post|delete)\(/g)]).toHaveLength(5);
    expect([...route.matchAll(/requireShop\(identity, "ai\.manage"\)/g)]).toHaveLength(5);
    expect(route).not.toMatch(/router\.(post|delete)\(/);
  });
  it("the route never reads a user, shop or scope from the request body or URL", () => {
    expect(route).not.toMatch(/req\.(params|body)\??\.?(shopId|userId|scope)/);
    expect(route).toContain("getAuth(req).userId");
  });
  it("every change in the service writes an audit row in the same transaction", () => {
    expect(service.match(/writeAudit\(/g)).toHaveLength(2);
    expect(service).toContain("inShopTx");
    expect(service).not.toContain("inJobTx");
  });
  it("the shop switch is written with scope shop and a null target and tool; platform scope never appears", () => {
    expect(repo).toContain("values ('shop', $1, null, $2, null,");
    expect(repo).not.toMatch(/'platform'/);
  });
  it("no statement can delete a budget, a switch or a run", () => {
    expect(repo).not.toMatch(/\bdelete\s+from\b/i);
  });
  it("every statement names the shop", () => {
    expect(
      repo.match(/shop_id = \$1|values \('shop', \$1|where id = \$1/g)!.length,
    ).toBeGreaterThanOrEqual(10);
  });
});
