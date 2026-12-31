import { z } from "zod";
import type { Queryable } from "../../../db/pool.js";
import type { ToolDefinition, ToolRegistry } from "./registry.js";

/**
 * Phase 285: the CashFlow read tool of the merchant assistant. Read only: nothing is recorded, paid or cancelled.
 * Every number is computed HERE; the model only explains it. The warnings are fixed rules, the projection is a simple estimate.
 */
export interface CashflowReportRow {
  currency: string;
  cash: number; bank: number; wallet: number; receivable: number; payable: number;
  monthIncome: number; monthRefunds: number; monthExpense: number;
  lastMonthIncome: number; lastMonthExpense: number;
  dayOfMonth: number; daysInMonth: number;
}
export interface CashflowReportRepo {
  cashflow(q: Queryable): Promise<CashflowReportRow[]>;
}

export const pgCashflowReportRepo: CashflowReportRepo = {
  async cashflow(q) {
    const { rows } = await q.query("select * from private.ai_report_cashflow()");
    return (rows as Record<string, unknown>[]).map((r) => ({
      currency: String(r["currency"]),
      cash: Number(r["cash"]), bank: Number(r["bank"]), wallet: Number(r["wallet"]), receivable: Number(r["receivable"]), payable: Number(r["payable"]),
      monthIncome: Number(r["month_income"]), monthRefunds: Number(r["month_refunds"]), monthExpense: Number(r["month_expense"]),
      lastMonthIncome: Number(r["last_month_income"]), lastMonthExpense: Number(r["last_month_expense"]),
      dayOfMonth: Number(r["day_of_month"]), daysInMonth: Number(r["days_in_month"]),
    }));
  },
};

const amount = z.number().int();
const output = z.object({
  currencies: z.array(z.object({
    currency: z.string(), money_on_hand_minor: amount, to_receive_minor: amount, to_pay_minor: amount,
    month_income_minor: amount, month_refunds_minor: amount, month_expense_minor: amount, month_net_minor: amount,
    last_month_income_minor: amount, last_month_expense_minor: amount,
    /** A straight-line estimate, null in the first six days of a month. */
    projected_month_net_minor: amount.nullable(),
    warnings: z.array(z.enum(["spending_above_income", "spending_far_above_last_month", "bills_above_money_on_hand"])),
  })),
});

export function summarizeCashflow(rows: CashflowReportRow[]): z.infer<typeof output> {
  return {
    currencies: rows.map((r) => {
      const onHand = r.cash + r.bank + r.wallet;
      const net = r.monthIncome - r.monthRefunds - r.monthExpense;
      const warnings: z.infer<typeof output>["currencies"][number]["warnings"] = [];
      if (r.monthExpense > r.monthIncome - r.monthRefunds) warnings.push("spending_above_income");
      if (r.lastMonthExpense > 0 && r.monthExpense > r.lastMonthExpense * 1.5) warnings.push("spending_far_above_last_month");
      if (r.payable > onHand) warnings.push("bills_above_money_on_hand");
      return {
        currency: r.currency, money_on_hand_minor: onHand, to_receive_minor: r.receivable, to_pay_minor: r.payable,
        month_income_minor: r.monthIncome, month_refunds_minor: r.monthRefunds, month_expense_minor: r.monthExpense, month_net_minor: net,
        last_month_income_minor: r.lastMonthIncome, last_month_expense_minor: r.lastMonthExpense,
        projected_month_net_minor: r.dayOfMonth >= 7 ? Math.round((net / r.dayOfMonth) * r.daysInMonth) : null,
        warnings,
      };
    }),
  };
}

export function createCashflowTools(deps: { repo: CashflowReportRepo }): ToolDefinition[] {
  return [
    {
      key: "shop.cashflow_summary", scope: "shop", riskClass: "read", requiredPermission: "cashflow.read", limits: [], idempotency: "none_read_only",
      inputSchema: z.object({}).strict(), outputSchema: output,
      description: "The shop's books by currency in minor units: money on hand, to receive, to pay, this and last month, an estimate and warnings.",
      execute: async (ctx) => summarizeCashflow(await deps.repo.cashflow(ctx.q)),
    },
  ];
}

export function registerCashflowTools(registry: ToolRegistry, repo: CashflowReportRepo = pgCashflowReportRepo): void {
  for (const tool of createCashflowTools({ repo })) registry.register(tool);
}
