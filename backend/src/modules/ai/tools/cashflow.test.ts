import { describe, expect, it } from "vitest";
import { summarizeCashflow } from "./cashflow.js";

const row = { currency: "PKR", cash: 100, bank: 0, wallet: 0, receivable: 50, payable: 500, monthIncome: 1000, monthRefunds: 100, monthExpense: 1200, lastMonthIncome: 0, lastMonthExpense: 400, dayOfMonth: 10, daysInMonth: 30 };

describe("cashflow summary", () => {
  it("does the arithmetic and raises the fixed warnings", () => {
    const [c] = summarizeCashflow([row]).currencies;
    expect(c?.month_net_minor).toBe(-300);
    expect(c?.projected_month_net_minor).toBe(-900);
    expect(c?.warnings).toEqual(["spending_above_income", "spending_far_above_last_month", "bills_above_money_on_hand"]);
  });
  it("gives no estimate early in the month", () => {
    expect(summarizeCashflow([{ ...row, dayOfMonth: 3 }]).currencies[0]?.projected_month_net_minor).toBeNull();
  });
});
