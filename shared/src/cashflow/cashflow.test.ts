import { describe, expect, it } from "vitest";
import { accountBalance, checkJournal, journalFor, planIncludes, postingKey, productsOfPlan, reverseJournal, permissionsForProducts, sellsProducts } from "./index.js";

describe("ledger", () => {
  const sale = journalFor({ kind: "payment_received", place: "wallet" }, 5000, "PKR");

  it("accepts a balanced journal and refuses bad ones", () => {
    expect(checkJournal(sale)).toBeNull();
    expect(checkJournal({ ...sale, currency: "rs" })).toBe("currency");
    expect(checkJournal({ ...sale, lines: sale.lines.slice(0, 1) })).toBe("too_few_lines");
    expect(checkJournal(journalFor({ kind: "credit_sale" }, 0, "PKR"))).toBe("amount");
    expect(checkJournal(journalFor({ kind: "credit_sale" }, 10.5, "PKR"))).toBe("amount");
    expect(checkJournal({ currency: "PKR", lines: [sale.lines[0]!, { account: "income", side: "credit", amountMinor: 1 }] })).toBe("unbalanced");
  });

  it("a reversal brings every balance back to zero", () => {
    const both = [sale, reverseJournal(sale)];
    expect(accountBalance(both, "wallet", "PKR")).toBe(0);
    expect(accountBalance(both, "income", "PKR")).toBe(0);
  });

  it("follows a credit sale until it is collected, and never mixes currencies", () => {
    const journals = [
      journalFor({ kind: "credit_sale" }, 900, "PKR"),
      journalFor({ kind: "receivable_collected", place: "cash" }, 400, "PKR"),
      journalFor({ kind: "payment_received", place: "cash" }, 7, "USD"),
    ];
    expect(accountBalance(journals, "receivable", "PKR")).toBe(500);
    expect(accountBalance(journals, "cash", "PKR")).toBe(400);
    expect(accountBalance(journals, "income", "PKR")).toBe(900);
    expect(accountBalance(journals, "cash", "USD")).toBe(7);
  });

  it("gives one posting key per source and kind", () => {
    expect(postingKey("payment", "p1", "payment_received")).toBe("payment:p1:payment_received");
  });
});

describe("products of a plan", () => {
  it("supports CashFlow only, ChatDukan only and both", () => {
    expect(productsOfPlan(undefined)).toEqual(["chatdukan", "cashflow"]);
    expect(productsOfPlan(["cashflow"])).toEqual(["cashflow"]);
    expect(planIncludes(["chatdukan"], "cashflow")).toBe(false);
    expect(planIncludes("cashflow", "cashflow")).toBe(false);
  });
});

describe("permissions of a CashFlow only shop", () => {
  it("keeps the books and the account, drops selling", () => {
    expect(permissionsForProducts(["orders.create", "cashflow.read", "shop.read"], false)).toEqual(["cashflow.read", "shop.read"]);
    expect(permissionsForProducts(["orders.create"], true)).toEqual(["orders.create"]);
    expect(sellsProducts(["shop.read", "cashflow.read"])).toBe(false);
    expect(sellsProducts(["shop.read", "orders.create"])).toBe(true);
  });
});
