import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 117: text checks over the delivery service. They fail when the AI could do anything here, when the service writes an order or a payment, when a
// move skips the rule check, or when a database write skips the shop.
const strip = (s: string): string => s.replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, "");
const service = strip(readFileSync(new URL("./service.ts", import.meta.url), "utf8"));
const repo = strip(readFileSync(new URL("./repo.ts", import.meta.url), "utf8"));

describe("delivery service guard", () => {
  it("has no AI actor and no agent transaction", () => {
    expect(service).not.toMatch(/inAgentTx|"ai"|agentId|runId/);
    expect(service).toContain("tx.inShopTx(");
    expect(service).toContain("tx.inJobTx(");
    expect(service).not.toContain("inUserTx");
  });
  it("every move asks the rules of phase 115 first", () => {
    expect(service.match(/checkDeliveryTransition\(/g)?.length).toBeGreaterThanOrEqual(3);
    expect(service).toContain("checkCodCollection(");
    expect(service).toContain("canSettleCod(");
    expect(service).toContain("actorOf(q, shopId, userId)");
  });
  it("the service and the repo never write an order or a payment", () => {
    for (const text of [service, repo])
      expect(text).not.toMatch(
        /(insert into|update|delete from) public\.(payments|orders|order_items|stock)/i,
      );
    expect(service).not.toMatch(/payments?Service|ordersService|OrderAcceptance/);
  });
  it("every statement of the repo names the shop (or goes through the shop's own function), and a write names the version and the status it expects", () => {
    const sql = (repo.match(/`[^`]*`|"select [^"]*"/g) ?? []).filter((x) =>
      /(select|insert|update) /i.test(x),
    );
    expect(sql.length).toBeGreaterThan(10);
    for (const st of sql)
      if (!/insert into/i.test(st))
        expect(st, st).toMatch(
          /shop_id = \$1|private\.(delivery_order_facts|member_permissions|is_active_rider)\(\$1/,
        );
    for (const m of repo.match(/update public\.deliveries set[\s\S]*?returning/g) ?? [])
      expect(m).toMatch(/version = \$3/);
    expect((repo.match(/update public\.deliveries set/g) ?? []).length).toBe(3);
  });
  it("writes an audit row and the events for every change, and the settlement event for the payment side", () => {
    for (const a of [
      "delivery.open",
      "delivery.assign",
      "delivery.pick_up",
      "delivery.start_transit",
      "delivery.record_cash",
      "delivery.deliver",
      "delivery.fail",
      "delivery.return",
      "delivery.cancel",
      "delivery.settle",
      "delivery.courier_report",
    ]) {
      expect(service).toContain(`"${a}"`);
    }
    expect(service).toContain("deliveryEventsFor(from, d.status, d.method)");
    expect(service).toContain('"delivery.cod_settled"');
  });
  it("a courier delivery with cash is never delivered without the cash in the report, and a rider's own-delivery check is a fact of the backend", () => {
    expect(service).toContain("cashInReport: cash !== undefined");
    expect(service).toContain("r.assigneeUserId === o.userId");
  });
});
