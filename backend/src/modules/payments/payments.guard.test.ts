import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 105: text checks over the payment module. They fail when a later edit lets a proof confirm a payment, lets the AI act, or lets a statement forget the shop.
const read = (f: string): string => readFileSync(new URL(f, import.meta.url), "utf8");
const service = read("./service.ts");
const repo = read("./repo.ts");
const proofRegion = service.slice(
  service.indexOf("const check = async"),
  service.indexOf("const verdictAllowed"),
);

describe("payments module guards", () => {
  it("recording a proof can only move a payment to awaiting_review: the proof code never names confirmed, authorized or a refund", () => {
    expect(proofRegion.length).toBeGreaterThan(500);
    expect(proofRegion).toContain('to: PaymentStatus = "awaiting_review"');
    for (const word of [
      '"confirmed"',
      '"authorized"',
      '"refunded"',
      '"partially_refunded"',
      "merchant_confirmed",
      "provider_confirmed",
    ])
      expect(proofRegion, word).not.toContain(word);
    expect(proofRegion).toContain('actor: "system"');
  });
  it("only `review` (the merchant) and, since phase 119, the settlement of a cash on delivery payment (the system, for method `cod` only) confirm; the level comes from the rules of phase 103, never from the request", () => {
    expect((service.match(/to: "confirmed"/g) ?? []).length).toBe(2);
    expect(service).toContain(
      'checkPaymentTransition({ from: p.status, to: "confirmed", actor: "merchant", method: p.methodKey })',
    );
    expect(service).toContain(
      'checkPaymentTransition({ from: p.status, to: "confirmed", actor: "system", method: "cod", facts: { delivered: true, cashRecorded: true } })',
    );
    expect((service.match(/actor: "system", method: "cod"/g) ?? []).length).toBe(1);
    expect(service).toContain("v.verification");
    expect(service).not.toMatch(/verificationLevel: b\.data|level: b\.data|level: input/);
  });
  it("a flagged proof needs the merchant to say they saw the warnings", () => {
    expect(service).toContain("p.proofFlags.length > 0 && !b.data.acknowledgeFlags");
    expect(service).toContain("flags_not_acknowledged");
  });
  it("no AI actor anywhere: the only actors are the merchant and the system", () => {
    expect(service).not.toMatch(/type: "ai"|kind: "ai"|inAgentTx/);
    expect(service).toContain(
      'export type PaymentActorRef = { kind: "merchant"; userId: string } | { kind: "system" };',
    );
  });
  it("every statement of the repo names the shop, every write checks the version and the status, nothing deletes", () => {
    const statements = [
      ...repo.matchAll(
        /(?:"((?:select|insert|update)[^"]*)"|`((?:select|insert|update)[\s\S]*?)`)/g,
      ),
    ].map((m) => m[1] ?? m[2] ?? "");
    expect(statements.length).toBeGreaterThanOrEqual(11);
    for (const s of statements)
      expect(s, s.slice(0, 60)).toMatch(/shop_id|from public\.shops where id = \$1/);
    expect(repo).not.toMatch(/\bdelete from\b/i);
    for (const w of ["recordProof", "transition"]) {
      const body = repo.slice(
        repo.indexOf(`async ${w}(`),
        repo.indexOf("async ", repo.indexOf(`async ${w}(`) + 10),
      );
      expect(body, w).toContain("version = $3 and status = $4");
      expect(body, w).toContain("version = version + 1");
    }
  });
  it("the picture's reading is read by this module's strict reader and the caller names only the picture id", () => {
    expect(service).toContain("readStoredPayment(raw)");
    expect(read("./schemas.ts")).toContain(
      "export const proofFromMediaSchema = z.object({ expectedVersion: version.optional(), mediaId: id }).strict();",
    );
  });
  it("every schema is strict (an unknown key is refused)", () => {
    const schemas = read("./schemas.ts");
    const objects = (schemas.match(/z\.object\(/g) ?? []).length;
    const stricts = (schemas.match(/\)\.strict\(\)/g) ?? []).length;
    expect(objects).toBeGreaterThan(5);
    expect(stricts).toBe(objects);
  });
});
