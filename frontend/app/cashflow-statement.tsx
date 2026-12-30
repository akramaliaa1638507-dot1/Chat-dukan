"use client";

import { formatMoney, parseStatementCsv } from "@chatdukan/shared";
import type { ShopMembership } from "@chatdukan/shared";
import { useCashflowAccounts, useCashflowStatement, useImportCashflowStatement, useMatchCashflowLine } from "@chatdukan/shared/hooks";
import { useErrorMessage, useLanguage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const input = "rounded border border-slate-300 px-2 py-1";
const button = "self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";

/** Statement matching (phase 281): paste CSV rows, then confirm each suggested match. */
export function CashflowStatement({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const errorMessage = useErrorMessage();
  const accounts = useCashflowAccounts(shop.id);
  const [accountId, setAccountId] = useState("");
  const [csv, setCsv] = useState("");
  const statement = useCashflowStatement(shop.id, accountId);
  const load = useImportCashflowStatement(shop.id);
  const match = useMatchCashflowLine(shop.id);
  const parsed = parseStatementCsv(csv, shop.default_currency);
  const money = (amountMinor: number) => formatMoney({ amount_minor: amountMinor, currency: shop.default_currency }, language);
  const failure = statement.error ?? load.error ?? match.error;
  const canWrite = shop.permissions.includes("cashflow.write");

  return (
    <section className="mt-6 flex flex-col gap-2 text-sm">
      <h2 className="text-lg font-semibold">{t("cashflow.statement")}</h2>
      {failure && <p role="alert" className="text-red-700">{errorMessage(failure)}</p>}
      <select className={input} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
        <option value="">{t("cashflow.chooseStatementAccount")}</option>
        {accounts.data?.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
      {accountId && canWrite && (
        <>
          <p className="text-slate-500">{t("cashflow.csvHelp")}</p>
          <textarea className={input} rows={5} dir="ltr" value={csv} onChange={(e) => setCsv(e.target.value)} />
          {parsed.badRows.length > 0 && <p className="text-red-700">{t("cashflow.badRows")}: {parsed.badRows.join(", ")}</p>}
          <button
            type="button"
            className={button}
            disabled={parsed.lines.length === 0 || parsed.lines.length > 500 || parsed.badRows.length > 0 || load.isPending}
            onClick={() => load.mutate(
              { accountId, body: { lines: parsed.lines.map((l) => ({ date: l.date, amount_minor: l.amountMinor, reference: l.reference })) } },
              { onSuccess: () => setCsv("") },
            )}
          >
            {t("cashflow.importStatement")}
          </button>
        </>
      )}
      <ul className="flex flex-col gap-2">
        {statement.data?.lines.map((l) => {
          const suggestion = l.suggested_journal_id;
          return (
            <li key={l.id} className="flex flex-wrap items-center gap-2 rounded border border-slate-200 p-2">
              <span>{l.date}</span>
              <span className="font-medium">{money(l.amount_minor)}</span>
              <span className="text-slate-500">{l.reference}</span>
              <span>{t(l.matched ? "cashflow.matched" : suggestion ? "cashflow.matchFound" : "cashflow.notInBooks")}</span>
              {!l.matched && suggestion && canWrite && (
                <button type="button" className={button} disabled={match.isPending} onClick={() => match.mutate({ lineId: l.id, journalId: suggestion })}>{t("cashflow.confirmMatch")}</button>
              )}
            </li>
          );
        })}
      </ul>
      {statement.data && statement.data.unmatched_books.length > 0 && (
        <>
          <h3 className="font-semibold">{t("cashflow.notOnStatement")}</h3>
          <ul>
            {statement.data.unmatched_books.map((b) => <li key={b.journal_id}>{b.date} · {money(b.amount_minor)}</li>)}
          </ul>
        </>
      )}
    </section>
  );
}
