import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 112: text checks over the refund service. They fail when the AI could do more than open a request, when the service writes the payment itself,
// when a decision skips the rule check, or when a database write skips the shop.
const strip = (s: string): string => s.replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, "");
const service = strip(readFileSync(new URL("./service.ts", import.meta.url), "utf8"));
const repo = strip(readFileSync(new URL("./repo.ts", import.meta.url), "utf8"));
const method = (name: string): string => {
  // `open` hands its work to `openWith` (also used by `openIn`, the AI's path).
  if (name === "open")
    return service.slice(
      service.indexOf("const openWith = "),
      service.indexOf("const self: RefundsService"),
    );
  const start = service.indexOf(`    ${name}: (`);
  expect(start, name).toBeGreaterThan(-1);
  const next = service.slice(start + 10).search(/\n {4}[a-zA-Z]+: \(/);
  return service.slice(start, next === -1 ? undefined : start + 10 + next);
};

describe("refund service guard", () => {
  it("only `open` takes an actor that may be the AI; the decisions take a person or the system", () => {
    expect(service).toContain(
      'export type RefundActorRef = { kind: "merchant"; userId: string } | { kind: "system" } | { kind: "ai"; agentId: string; runId: string };',
    );
    expect(service).toContain(
      'export type RefundDecider = { kind: "merchant"; userId: string } | { kind: "system" };',
    );
    expect(service).toMatch(/open\(by: RefundActorRef,/);
    expect(service).toMatch(/fail\(by: RefundDecider,/);
    for (const m of ["approve", "reject", "complete"])
      expect(service, m).toMatch(new RegExp(`${m}\\(userId: string,`));
    for (const m of ["approve", "reject", "complete", "fail"])
      expect(method(m), m).not.toMatch(/\bai\b|"ai"|inAgentTx/);
  });
  it("every move asks the rules of phase 110 first, and the amount is checked again with the payment locked", () => {
    for (const m of ["open", "approve", "reject", "complete", "fail"])
      expect(method(m), m).toContain("checkRefundTransition(");
    for (const m of ["open", "approve"]) {
      expect(method(m), m).toContain("amountOrThrow(");
      expect(method(m), m).toContain("true)");
    }
    expect(method("complete")).toContain("moneyReturnedStated: b.data.moneyReturned");
  });
  it("the service never writes the payment: the database trigger does it", () => {
    expect(service).not.toMatch(/update public\.payments/i);
    expect(repo).not.toMatch(/update public\.payments/i);
    expect(repo).not.toMatch(/(insert into|update|delete from) public\.(payments|orders)/i);
  });
  it("every statement of the repo names the shop, and a write names the version and the status it expects", () => {
    const statements = repo.match(/`[^`]*`|"select [^"]*"/g) ?? [];
    const sql = statements.filter((x) => /(select|insert|update) /i.test(x));
    expect(sql.length).toBeGreaterThan(8);
    for (const st of sql) if (!/insert into/i.test(st)) expect(st, st).toMatch(/shop_id = \$1/);
    const update = repo.match(/update public\.refunds set[\s\S]*?returning/);
    expect(update?.[0]).toMatch(/version = \$3 and status = \$4/);
  });
  it("the service writes an audit row for every change and takes only the three tx kinds", () => {
    for (const a of [
      "refund.open",
      "refund.approve",
      "refund.reject",
      "refund.complete",
      "refund.fail",
    ])
      expect(service).toContain(`"${a}"`);
    expect(service).toContain("tx.inShopTx(");
    expect(service).toContain("tx.inJobTx(");
    expect(service).toContain("tx.inAgentTx(");
    expect(service).not.toContain("inUserTx");
  });
  it("a provider refund needs a provider that can refund (none does yet)", () => {
    expect(service).toContain("providerCanRefund = deps.providerCanRefund ?? (() => false)");
  });
});
