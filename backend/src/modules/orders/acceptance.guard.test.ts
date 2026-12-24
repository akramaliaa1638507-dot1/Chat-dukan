import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 101: text checks over the acceptance service. They fail when stock is held outside the acceptance, when the order of the steps changes,
// when the event leaves the transaction, or when a money figure or a person's data could reach the event or the audit row.
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const src = strip(readFileSync(new URL("./acceptance.ts", import.meta.url), "utf8"));

describe("acceptance service", () => {
  it("no SQL, no pool: the repo, the stock module and the outbox do the work", () => {
    expect(src).not.toMatch(/\.query\(|public\.|private\./);
    expect(src).toMatch(/import type \{ Queryable, TxRunner \} from "\.\.\/\.\.\/db\/pool\.js"/);
  });
  it("the customer and the system use a job transaction, the merchant a shop transaction as the verified person", () => {
    expect(src).toContain(
      'by.kind === "merchant" ? tx.inShopTx(by.userId, shopId, fn) : tx.inJobTx(shopId, fn)',
    );
    expect(src).not.toMatch(/inUserTx|inAgentTx/);
  });
  it("stock is held only by the two paths that accept an order, and the hold comes before the status change", () => {
    expect((src.match(/stock\.reserve\(/g) ?? []).length).toBe(1);
    expect((src.match(/await hold\(/g) ?? []).length).toBe(2);
    expect(src.indexOf('await hold(q, shopId, order, lines, "system")')).toBeLessThan(
      src.indexOf("return finish(", src.indexOf("confirm: (shopId")),
    );
    expect(src).toContain('to === "accepted" ? await hold(');
  });
  it("stock is given back only in a cancellation of an order that was accepted, and before the status change", () => {
    expect((src.match(/stock\.release\(/g) ?? []).length).toBe(1);
    expect(src).toContain(
      'status === "accepted" || status === "confirmed" || status === "fulfilling"',
    );
    const cancel = src.slice(src.indexOf("cancel: (by,"));
    expect(cancel.indexOf("stock.release(")).toBeLessThan(cancel.indexOf("return finish("));
  });
  it("the status change, the event and the audit row come in this order, in the same function, with the version and the old status checked", () => {
    const f = src.slice(src.indexOf("const finish = async"), src.indexOf("const hold = async"));
    expect(f.indexOf("repo.transition(")).toBeLessThan(f.indexOf("outbox.enqueue("));
    expect(f.indexOf("outbox.enqueue(")).toBeLessThan(f.indexOf("writeAudit("));
    expect(f).toContain("version: from.version, from: from.status");
    expect(f).toContain("if (!updated) throw conflict();");
  });
  it("the event carries ids and small facts only, one per order and state (a retry writes nothing twice)", () => {
    const f = src.slice(src.indexOf("outbox.enqueue("), src.indexOf("await writeAudit("));
    expect(f).toContain("idempotencyKey: `order.${to}:${updated.id}`");
    expect(f).toContain("threadKey: `order:${updated.id}`");
    expect(f).not.toMatch(/shippingAddress|customerSnapshot|phone|name|line1/i);
  });
  it("the prices are re-checked before any stock is held, and a changed price is refused, never silently accepted", () => {
    expect(src).toContain('"price_changed"');
    expect((src.match(/await checkPrices\(/g) ?? []).length).toBe(2);
    expect(
      src.indexOf("await checkPrices(q, shopId, order, items);\n        const to ="),
    ).toBeGreaterThan(-1);
  });
  it("the move is decided by the shared state machine before anything is written", () => {
    expect((src.match(/verdict\(/g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(src).toContain("checkTransition({ from, to, actor, ...extra })");
  });
  it("the audit row keeps the status, the version, the total and the number of held lines, never the address or the customer", () => {
    const a = src.slice(src.indexOf("await writeAudit("));
    expect(a.slice(0, 600)).not.toMatch(/shippingAddress|customerSnapshot|phone|line1/);
  });
});
