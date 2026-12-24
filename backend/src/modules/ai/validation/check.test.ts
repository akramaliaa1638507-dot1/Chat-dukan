import { describe, expect, it } from "vitest";
import { addressRulesFor } from "./address.js";
import { checkOrderContext } from "./check.js";
import type { DeliveryFacts } from "./delivery.js";
import { createOrderContextService } from "./service.js";
import type { ContextRepo } from "./repo.js";
import type { Queryable, TxRunner } from "../../../db/pool.js";

const rules = addressRulesFor("PK");
const facts = (over: Partial<DeliveryFacts> = {}): DeliveryFacts => ({
  methods: ["couriers"],
  coverage: [{ courierKey: "c1", city: "karachi", codSupported: true }],
  codAllowed: true,
  ...over,
});
const full = { city: "Karachi", line1: "House 12, Street 4, Gulshan" };

describe("checkOrderContext", () => {
  it("a full address in a covered city with cash on delivery is ready, with no question", () => {
    const r = checkOrderContext(full, rules, facts());
    expect(r.ready).toBe(true);
    expect(r.clarifications).toEqual([]);
    expect(r.payments).toEqual(["cash_on_delivery"]);
    expect(r.handover).toBe(false);
  });
  it("an empty address asks for the fields and says nothing about delivery yet", () => {
    const r = checkOrderContext({}, rules, facts());
    expect(r.clarifications).toEqual([{ kind: "address_missing", fields: ["city", "line1"] }]);
    expect(r.delivery).toBeNull();
    expect(r.ready).toBe(false);
  });
  it("a city with a missing street still checks delivery for that city", () => {
    const r = checkOrderContext({ city: "Gwadar" }, rules, facts());
    expect(r.clarifications.map((c) => c.kind)).toEqual([
      "address_missing",
      "delivery_not_covered",
    ]);
    expect(r.clarifications[1]).toEqual({ kind: "delivery_not_covered", city: "Gwadar" });
  });
  it("no delivery method at all is a hand-over, not a question", () => {
    const r = checkOrderContext(full, rules, facts({ methods: [] }));
    expect(r.handover).toBe(true);
    expect(r.clarifications).toEqual([{ kind: "no_delivery_method" }]);
    expect(r.ready).toBe(false);
  });
  it("covered but no way to pay is a hand-over with the reason", () => {
    const a = checkOrderContext(full, rules, facts({ codAllowed: false }));
    expect(a.handover).toBe(true);
    expect(a.clarifications).toEqual([{ kind: "no_payment_method", reason: "cod_not_allowed" }]);
    const b = checkOrderContext(
      full,
      rules,
      facts({ coverage: [{ courierKey: "c1", city: "karachi", codSupported: false }] }),
    );
    expect(b.clarifications).toEqual([
      { kind: "no_payment_method", reason: "cod_not_possible_here" },
    ]);
  });
  it("a too short or too long line is a question and the answer carries no customer text", () => {
    const r = checkOrderContext({ city: "Karachi", line1: "ghar" }, rules, facts());
    expect(r.clarifications).toEqual([{ kind: "address_too_short", fields: ["line1"] }]);
    expect(JSON.stringify(r.clarifications)).not.toContain("ghar");
    expect(r.ready).toBe(false);
  });
});

describe("order context service", () => {
  const q: Queryable = { query: async () => ({ rows: [], rowCount: 0 }) };
  const mk = (row: Awaited<ReturnType<ContextRepo["load"]>>) => {
    const seen: string[] = [];
    const tx: TxRunner = {
      inUserTx: () => {
        throw new Error("no");
      },
      inShopTx: () => {
        throw new Error("no");
      },
      inJobTx: () => {
        throw new Error("no");
      },
      inAgentTx: async (shopId, fn) => {
        seen.push(`agent ${shopId}`);
        return fn(q);
      },
    };
    return { svc: createOrderContextService({ tx, repo: { load: async () => row } }), seen };
  };
  it("reads in ONE agent transaction of the shop and applies the rules of its country", async () => {
    const { svc, seen } = mk({ country: "PK", facts: facts() });
    const r = await svc.check("shop-1", full);
    expect(seen).toEqual(["agent shop-1"]);
    expect(r?.ready).toBe(true);
  });
  it("a shop that does not exist gives null", async () => {
    expect(await mk(null).svc.check("nope", full)).toBeNull();
  });
});
