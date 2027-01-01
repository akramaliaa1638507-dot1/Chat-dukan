"use client";

import { ACCOUNT_KINDS, EXPENSE_CATEGORIES, formatMoney, majorTextToMinor } from "@chatdukan/shared";
import type { CreateAccountRequest, CreateExpenseRequest, ShopMembership } from "@chatdukan/shared";
import {
  useActiveShop, useCancelCashflowExpense, useCashflowAccounts, useCashflowExpenses, useCashflowSummary, useCreateCashflowAccount,
  useCreateCashflowExpense, usePayCashflowExpense,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useLanguage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { CashflowStatement } from "./cashflow-statement";
import { CashflowApiKeys } from "./cashflow-api-keys";
import { CashflowInvoices } from "./cashflow-invoices";
import { MoneyCard } from "./cashflow-money-card";

const input = "w-full rounded-xl border border-slate-300 px-3 py-2";
const button = "rounded-xl bg-slate-900 px-4 py-3 font-semibold text-white disabled:opacity-50";
const plainButton = "self-start rounded-lg border border-slate-300 px-3 py-1 disabled:opacity-50";
const box = "rounded-2xl border border-slate-200 p-4";

/** CashFlow (phases 279, 288): the books of the shop. The server decides every permission; hiding a form is only a hint. */
export function CashflowPanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || activeShop.status === "onboarding" || !activeShop.permissions.includes("cashflow.read")) return null;
  return <Cashflow shop={activeShop} />;
}

function Cashflow({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const errorMessage = useErrorMessage();
  const summary = useCashflowSummary(shop.id);
  const accounts = useCashflowAccounts(shop.id);
  const expenses = useCashflowExpenses(shop.id);
  const addAccount = useCreateCashflowAccount(shop.id);
  const addExpense = useCreateCashflowExpense(shop.id);
  const pay = usePayCashflowExpense(shop.id);
  const cancel = useCancelCashflowExpense(shop.id);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<CreateAccountRequest["kind"]>("cash");
  const [category, setCategory] = useState<CreateExpenseRequest["category"]>("stock");
  const [amount, setAmount] = useState("");
  const [accountId, setAccountId] = useState("");
  const [form, setForm] = useState<"expense" | "invoice" | null>(null);
  // One key per expense being typed, so a double tap records it once.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const canWrite = shop.permissions.includes("cashflow.write");
  const currency = summary.data?.balances[0]?.currency ?? shop.default_currency;
  const minor = majorTextToMinor(amount, currency);
  const money = (amountMinor: number, code: string) => formatMoney({ amount_minor: amountMinor, currency: code }, language);
  const failure = summary.error ?? expenses.error ?? addAccount.error ?? addExpense.error ?? pay.error ?? cancel.error;

  const balances = summary.data?.balances ?? [];

  return (
    <div className="mt-4 flex flex-col gap-3 text-sm">
      {failure && <p role="alert" className="text-red-700">{errorMessage(failure)}</p>}
      {(summary.isPending || expenses.isPending) && <p>{t("cashflow.loading")}</p>}
      {summary.data && balances.length === 0 && <p className={`${box} text-slate-600`}>{t("cashflow.empty")}</p>}
      {balances.map((b) => (
        <div key={b.currency} className="flex flex-col gap-3">
          <MoneyCard balances={b} />
          <dl className="grid grid-cols-2 gap-3">
            {(
              [
                ["cashflow.figure.month_income", b.month_income - b.month_refunds],
                ["cashflow.figure.month_expense", b.month_expense],
                ["cashflow.figure.receivable", b.receivable],
                ["cashflow.figure.payable", b.payable],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className={box}>
                <dt className="text-xs text-slate-500">{t(label)}</dt>
                <dd className="text-lg font-semibold">{money(value, b.currency)}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}

      {canWrite && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <button type="button" className={button} aria-expanded={form === "expense"} onClick={() => setForm(form === "expense" ? null : "expense")}>
              + {t("cashflow.newExpense")}
            </button>
            <button type="button" className={button} aria-expanded={form === "invoice"} onClick={() => setForm(form === "invoice" ? null : "invoice")}>
              + {t("cashflow.newInvoice")}
            </button>
          </div>

          {form === "expense" && (
            <div className={`${box} flex flex-col gap-2`}>
              <h2 className="font-semibold">{t("cashflow.addExpense")}</h2>
              <select className={input} value={category} onChange={(e) => setCategory(e.target.value as CreateExpenseRequest["category"])}>
                {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{t(`cashflow.category.${c}`)}</option>)}
              </select>
              <input className={input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={t("cashflow.amount")} />
              <select className={input} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">{t("cashflow.notPaidYet")}</option>
                {accounts.data?.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <button
                type="button"
                className={button}
                disabled={!minor || addExpense.isPending}
                onClick={() => addExpense.mutate(
                  { category, amount_minor: minor as number, idempotency_key: key, ...(accountId ? { paid_account_id: accountId } : {}) },
                  { onSuccess: () => { setAmount(""); setKey(crypto.randomUUID()); setForm(null); } },
                )}
              >
                {t("cashflow.save")}
              </button>
            </div>
          )}
        </>
      )}
      {form === "invoice" && <CashflowInvoices shop={shop} />}

      {(expenses.data?.expenses.length ?? 0) > 0 && <h2 className="mt-2 text-xs font-semibold text-slate-500">{t("cashflow.recent")}</h2>}
      <ul className="flex flex-col gap-2">
        {expenses.data?.expenses.map((e) => (
          <li key={e.id} className={`${box} flex flex-col gap-2`}>
            <div className="flex justify-between gap-2 font-semibold">
              <span>{t(`cashflow.category.${e.category}`)}</span>
              <span>{money(e.amount_minor, e.currency)}</span>
            </div>
            <span className="text-xs text-slate-500">{t(e.cancelled_at ? "cashflow.cancelled" : e.paid_at ? "cashflow.paid" : "cashflow.notPaidYet")}</span>
            <div className="flex flex-wrap gap-2">
              {!e.cancelled_at && !e.paid_at && canWrite && (
                <>
                  <select className={input} value={accountId} onChange={(ev) => setAccountId(ev.target.value)}>
                    <option value="">{t("cashflow.chooseAccount")}</option>
                    {accounts.data?.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                  <button type="button" className={plainButton} disabled={!accountId || pay.isPending} onClick={() => pay.mutate({ id: e.id, accountId })}>
                    {t("cashflow.payFromSelected")}
                  </button>
                </>
              )}
              {!e.cancelled_at && shop.permissions.includes("cashflow.approve") && (
                <button type="button" className={plainButton} disabled={cancel.isPending} onClick={() => cancel.mutate({ id: e.id })}>
                  {t("cashflow.cancel")}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>

      {canWrite && (
        <details className={box} open={accounts.data?.accounts.length === 0}>
          <summary className="font-semibold">{t("cashflow.addAccount")}</summary>
          <div className="mt-3 flex flex-col gap-2">
            <input className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("cashflow.accountName")} />
            <select className={input} value={kind} onChange={(e) => setKind(e.target.value as CreateAccountRequest["kind"])}>
              {ACCOUNT_KINDS.map((k) => <option key={k} value={k}>{t(`cashflow.figure.${k}`)}</option>)}
            </select>
            <button type="button" className={button} disabled={!name.trim() || addAccount.isPending} onClick={() => addAccount.mutate({ kind, name: name.trim() }, { onSuccess: () => setName("") })}>
              {t("cashflow.save")}
            </button>
            <ul className="text-slate-600">{accounts.data?.accounts.map((a) => <li key={a.id}>{a.name}</li>)}</ul>
          </div>
        </details>
      )}
      {form !== "invoice" && (
        <details className={box}>
          <summary className="font-semibold">{t("cashflow.invoices")}</summary>
          <CashflowInvoices shop={shop} />
        </details>
      )}
      <details className={box}>
        <summary className="font-semibold">{t("cashflow.statement")}</summary>
        <CashflowStatement shop={shop} />
      </details>
      {shop.permissions.includes("cashflow.approve") && (
        <details className={box}>
          <summary className="font-semibold">{t("cashflow.apiKeys")}</summary>
          <CashflowApiKeys shop={shop} />
        </details>
      )}
    </div>
  );
}
