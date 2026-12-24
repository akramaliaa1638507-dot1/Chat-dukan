import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (f: string): string => readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
const code = (f: string): string =>
  read(f)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

describe("validation guards (phase 27-2)", () => {
  it("the pure stages touch no database, network, provider, environment, clock or randomness", () => {
    for (const f of ["address.ts", "delivery.ts", "check.ts"])
      expect(code(f)).not.toMatch(
        /db\/pool|\.query\(|fetch\(|provider\/|gateway\/|process\.env|Math\.random|Date\.now|new Date/,
      );
  });
  it("the repo only reads and every shop table statement names the shop", () => {
    const t = code("repo.ts");
    expect(t).not.toMatch(/\b(insert\s+into|update\s+public|delete\s+from)\b/i);
    expect(
      t.match(/shop_id = \$1|where s\.id = \$1|sc\.shop_id = \$1/g)!.length,
    ).toBeGreaterThanOrEqual(3);
  });
  it("the service reads in one agent transaction and calls no AI", () => {
    const t = code("service.ts");
    expect(t).toMatch(/inAgentTx/);
    expect(t).not.toMatch(/inShopTx|inUserTx|inJobTx|callPrompt|gateway/);
  });
  it("no question carries customer text: clarifications hold kinds, field names and the city only", () => {
    const t = code("check.ts");
    expect(t).not.toMatch(/draft\.(line1|line2|postal_code)/);
    expect(t).toMatch(/kind: "delivery_not_covered", city/);
  });
  it("the only payment method is cash on delivery until the payment phases", () => {
    expect(code("delivery.ts")).toMatch(/type PaymentMethod = "cash_on_delivery";/);
  });
});
