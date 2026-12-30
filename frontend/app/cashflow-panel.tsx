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

const input = "rounded border border-slate-300 px-2 py-1";
const button = "self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "self-start rounded border border-slate-300 px-3 py-1 disabled:opacity-50";
const FIGURES = ["cash", "bank", "wallet", "receivable", "payable", "month_income", "month_refunds", "month_expense"] as const;

/** CashFlow (phase 279): the books of the shop. The server decides every permission; hiding a form is only a hint. */
export function CashflowPanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || activeShop.status === "onboarding" || !activeShop.permissions.includes("cashflow.read")) return null;
  return (
    <>
      <Cashflow shop={activeShop} />
      <CashflowInvoices shop={activeShop} />
      <CashflowStatement shop={activeShop} />
      {activeShop.permissions.includes("cashflow.approve") && <CashflowApiKeys shop={activeShop} />}
    </>
  );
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
  // One key per expense being typed, so a double tap records it once.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const canWrite = shop.permissions.includes("cashflow.write");
  const currency = summary.data?.balances[0]?.currency ?? shop.default_currency;
  const minor = majorTextToMinor(amount, currency);
  const money = (amountMinor: number, code: string) => formatMoney({ amount_minor: amountMinor, currency: code }, language);
  const failure = summary.error ?? expenses.error ?? addAccount.error ?? addExpense.error ?? pay.error ?? cancel.error;

  return (
    <section className="mt-6 flex flex-col gap-4 text-sm">
      {failure && <p role="alert" className="text-red-700">{errorMessage(failure)}</p>}
      {(summary.isPending || expenses.isPending) && <p>{t("cashflow.loading")}</p>}
      {summary.data?.balances.length === 0 && <p>{t("cashflow.empty")}</p>}
      {summary.data?.balances.map((b) => (
        <dl key={b.currency} className="grid grid-cols-2 gap-2">
          {FIGURES.map((f) => (
            <div key={f} className="rounded border border-slate-200 p-2">
              <dt className="text-slate-500">{t(`cashflow.figure.${f}`)}</dt>
              <dd className="font-medium">{money(b[f], b.currency)}</dd>
            </div>
          ))}
        </dl>
      ))}

      {canWrite && (
        <div className="flex flex-col gap-2">
          <h2 className="font-semibold">{t("cashflow.addAccount")}</h2>
          <input className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("cashflow.accountName")} />
          <select className={input} value={kind} onChange={(e) => setKind(e.target.value as CreateAccountRequest["kind"])}>
            {ACCOUNT_KINDS.map((k) => <option key={k} value={k}>{t(`cashflow.figure.${k}`)}</option>)}
          </select>
          <button type="button" className={button} disabled={!name.trim() || addAccount.isPending} onClick={() => addAccount.mutate({ kind, name: name.trim() }, { onSuccess: () => setName("") })}>
            {t("cashflow.save")}
          </button>

          <h2 className="mt-2 font-semibold">{t("cashflow.addExpense")}</h2>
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
              { onSuccess: () => { setAmount(""); setKey(crypto.randomUUID()); } },
            )}
          >
            {t("cashflow.save")}
          </button>
        </div>
      )}

      <ul className="flex flex-col gap-2">
        {expenses.data?.expenses.map((e) => (
          <li key={e.id} className="flex flex-wrap items-center gap-2 rounded border border-slate-200 p-2">
            <span>{t(`cashflow.category.${e.category}`)}</span>
            <span className="font-medium">{money(e.amount_minor, e.currency)}</span>
            <span className="text-slate-500">{t(e.cancelled_at ? "cashflow.cancelled" : e.paid_at ? "cashflow.paid" : "cashflow.notPaidYet")}</span>
            {!e.cancelled_at && !e.paid_at && canWrite && (
              <button type="button" className={plainButton} disabled={!accountId || pay.isPending} onClick={() => pay.mutate({ id: e.id, accountId })}>
                {t("cashflow.payFromSelected")}
              </button>
            )}
            {!e.cancelled_at && shop.permissions.includes("cashflow.approve") && (
              <button type="button" className={plainButton} disabled={cancel.isPending} onClick={() => cancel.mutate({ id: e.id })}>
                {t("cashflow.cancel")}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
