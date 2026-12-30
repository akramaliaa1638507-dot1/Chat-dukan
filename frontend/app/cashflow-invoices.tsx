"use client";

import { formatMoney, majorTextToMinor } from "@chatdukan/shared";
import type { CashflowInvoice, ShopMembership } from "@chatdukan/shared";
import { useCancelCashflowInvoice, useCashflowAccounts, useCashflowInvoices, useCreateCashflowInvoice, usePayCashflowInvoice } from "@chatdukan/shared/hooks";
import { useErrorMessage, useLanguage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const input = "rounded border border-slate-300 px-2 py-1";
const button = "self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "self-start rounded border border-slate-300 px-3 py-1 disabled:opacity-50";
const emptyLine = { description: "", quantity: "1", price: "" };

/** Invoices and receipts (phase 280), for sales outside ChatDukan orders. Sharing opens WhatsApp or mail; nothing is sent by us. */
export function CashflowInvoices({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const errorMessage = useErrorMessage();
  const invoices = useCashflowInvoices(shop.id);
  const accounts = useCashflowAccounts(shop.id);
  const create = useCreateCashflowInvoice(shop.id);
  const pay = usePayCashflowInvoice(shop.id);
  const cancel = useCancelCashflowInvoice(shop.id);
  const [customer, setCustomer] = useState("");
  const [lines, setLines] = useState([emptyLine]);
  const [accountId, setAccountId] = useState("");
  const [key, setKey] = useState(() => crypto.randomUUID());
  const money = (amountMinor: number, code: string) => formatMoney({ amount_minor: amountMinor, currency: code }, language);
  const parsed = lines.map((l) => ({
    description: l.description.trim(),
    quantity: Number(l.quantity),
    unit_minor: majorTextToMinor(l.price, shop.default_currency) ?? 0,
  }));
  const valid = customer.trim() !== "" && parsed.every((l) => l.description && Number.isInteger(l.quantity) && l.quantity > 0 && l.unit_minor > 0);
  const change = (index: number, field: keyof typeof emptyLine, value: string) =>
    setLines(lines.map((l, i) => (i === index ? { ...l, [field]: value } : l)));
  const text = (i: CashflowInvoice) =>
    `${shop.name}\n${t(i.paid_at ? "cashflow.receipt" : "cashflow.invoice")} #${i.paid_at ? i.receipt_number : i.number}\n${i.customer_name}: ${money(i.total_minor, i.currency)}`;
  const failure = invoices.error ?? create.error ?? pay.error ?? cancel.error;

  return (
    <section className="mt-6 flex flex-col gap-3 text-sm">
      <h2 className="text-lg font-semibold">{t("cashflow.invoices")}</h2>
      <p className="text-slate-500">{t("cashflow.invoiceNote")}</p>
      {failure && <p role="alert" className="text-red-700">{errorMessage(failure)}</p>}
      {shop.permissions.includes("cashflow.write") && (
        <div className="flex flex-col gap-2">
          <input className={input} value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder={t("cashflow.customerName")} />
          {lines.map((l, i) => (
            <div key={i} className="flex flex-col gap-1">
              <input className={input} value={l.description} onChange={(e) => change(i, "description", e.target.value)} placeholder={t("cashflow.item")} />
              <input className={input} inputMode="numeric" value={l.quantity} onChange={(e) => change(i, "quantity", e.target.value)} placeholder={t("cashflow.quantity")} />
              <input className={input} inputMode="decimal" value={l.price} onChange={(e) => change(i, "price", e.target.value)} placeholder={t("cashflow.price")} />
            </div>
          ))}
          <button type="button" className={plainButton} disabled={lines.length >= 50} onClick={() => setLines([...lines, emptyLine])}>{t("cashflow.addLine")}</button>
          <button
            type="button"
            className={button}
            disabled={!valid || create.isPending}
            onClick={() => create.mutate(
              { customer_name: customer.trim(), lines: parsed, idempotency_key: key },
              { onSuccess: () => { setCustomer(""); setLines([emptyLine]); setKey(crypto.randomUUID()); } },
            )}
          >
            {t("cashflow.makeInvoice")}
          </button>
          <select className={input} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">{t("cashflow.chooseAccount")}</option>
            {accounts.data?.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </div>
      )}
      <ul className="flex flex-col gap-2">
        {invoices.data?.invoices.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-2 rounded border border-slate-200 p-2">
            <span>#{i.number} {i.customer_name}</span>
            <span className="font-medium">{money(i.total_minor, i.currency)}</span>
            <span className="text-slate-500">{t(i.cancelled_at ? "cashflow.cancelled" : i.paid_at ? "cashflow.paid" : "cashflow.notPaidYet")}</span>
            {!i.cancelled_at && !i.paid_at && shop.permissions.includes("cashflow.write") && (
              <button type="button" className={plainButton} disabled={!accountId || pay.isPending} onClick={() => pay.mutate({ id: i.id, accountId })}>{t("cashflow.markPaid")}</button>
            )}
            {!i.cancelled_at && (
              <>
                <a className="underline" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(text(i))}`}>WhatsApp</a>
                <a className="underline" href={`mailto:?subject=${encodeURIComponent(shop.name)}&body=${encodeURIComponent(text(i))}`}>{t("cashflow.email")}</a>
              </>
            )}
            {!i.cancelled_at && shop.permissions.includes("cashflow.approve") && (
              <button type="button" className={plainButton} disabled={cancel.isPending} onClick={() => cancel.mutate({ id: i.id })}>{t("cashflow.cancel")}</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
