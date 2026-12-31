/**
 * CashFlow ledger rules (phase 274). Pure code: no database, no clock. Double entry: every journal has debit and credit
 * lines of ONE currency with equal totals. Money is a whole number of minor units. A posted journal is never changed;
 * a mistake is undone by a reversal journal.
 */
export const LEDGER_ACCOUNT_KINDS = ["cash", "bank", "wallet", "receivable", "payable", "income", "expense", "fees", "refunds", "equity"] as const;
export type LedgerAccountKind = (typeof LEDGER_ACCOUNT_KINDS)[number];
export type LedgerSide = "debit" | "credit";

export interface JournalLine {
  account: LedgerAccountKind;
  side: LedgerSide;
  amountMinor: number;
}

export interface Journal {
  currency: string;
  lines: readonly JournalLine[];
}

export type JournalProblem = "currency" | "too_few_lines" | "account" | "side" | "amount" | "unbalanced";

/** The first thing wrong with a journal, or null when it may be posted. */
export function checkJournal(journal: Journal): JournalProblem | null {
  if (!/^[A-Z]{3}$/.test(journal.currency)) return "currency";
  if (journal.lines.length < 2) return "too_few_lines";
  let debit = 0;
  let credit = 0;
  for (const line of journal.lines) {
    if (!LEDGER_ACCOUNT_KINDS.includes(line.account)) return "account";
    if (line.side !== "debit" && line.side !== "credit") return "side";
    if (!Number.isSafeInteger(line.amountMinor) || line.amountMinor <= 0) return "amount";
    if (line.side === "debit") debit += line.amountMinor;
    else credit += line.amountMinor;
  }
  if (!Number.isSafeInteger(debit) || !Number.isSafeInteger(credit)) return "amount";
  return debit === credit ? null : "unbalanced";
}

/** The journal that exactly undoes another one. */
export function reverseJournal(journal: Journal): Journal {
  return {
    currency: journal.currency,
    lines: journal.lines.map((l) => ({ ...l, side: l.side === "debit" ? "credit" : "debit" })),
  };
}

/** Accounts that grow with a debit. All others grow with a credit. */
const DEBIT_NORMAL: readonly LedgerAccountKind[] = ["cash", "bank", "wallet", "receivable", "expense", "fees", "refunds"];

/** Balance of one account in one currency. Currencies are never added together. */
export function accountBalance(journals: readonly Journal[], account: LedgerAccountKind, currency: string): number {
  let debitMinusCredit = 0;
  for (const journal of journals) {
    if (journal.currency !== currency) continue;
    for (const line of journal.lines) {
      if (line.account !== account) continue;
      debitMinusCredit += line.side === "debit" ? line.amountMinor : -line.amountMinor;
    }
  }
  // `|| 0` turns -0 into 0.
  return (DEBIT_NORMAL.includes(account) ? debitMinusCredit : -debitMinusCredit) || 0;
}
