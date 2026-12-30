import type { Journal, LedgerAccountKind } from "./ledger.js";

/** Where the money is held by the MERCHANT. CashFlow never holds anyone's money. */
export type MoneyPlace = "cash" | "bank" | "wallet";

export type MoneyEvent =
  | { kind: "payment_received"; place: MoneyPlace }
  | { kind: "credit_sale" }
  | { kind: "receivable_collected"; place: MoneyPlace }
  | { kind: "refund_paid"; place: MoneyPlace }
  | { kind: "expense_paid"; place: MoneyPlace }
  | { kind: "bill_received" }
  | { kind: "bill_paid"; place: MoneyPlace }
  | { kind: "provider_fee"; place: MoneyPlace }
  | { kind: "money_moved"; from: MoneyPlace; to: MoneyPlace };

function pair(event: MoneyEvent): [debit: LedgerAccountKind, credit: LedgerAccountKind] {
  switch (event.kind) {
    case "payment_received":
      return [event.place, "income"];
    case "credit_sale":
      return ["receivable", "income"];
    case "receivable_collected":
      return [event.place, "receivable"];
    case "refund_paid":
      return ["refunds", event.place];
    case "expense_paid":
      return ["expense", event.place];
    case "bill_received":
      return ["expense", "payable"];
    case "bill_paid":
      return ["payable", event.place];
    case "provider_fee":
      return ["fees", event.place];
    case "money_moved":
      return [event.to, event.from];
  }
}

/** The one journal for a money event. */
export function journalFor(event: MoneyEvent, amountMinor: number, currency: string): Journal {
  const [debit, credit] = pair(event);
  return {
    currency,
    lines: [
      { account: debit, side: "debit", amountMinor },
      { account: credit, side: "credit", amountMinor },
    ],
  };
}

/** The key that makes one source post once per shop (a unique constraint in phase 275). */
export function postingKey(sourceType: string, sourceId: string, kind: MoneyEvent["kind"] | "reversal"): string {
  return `${sourceType}:${sourceId}:${kind}`;
}
