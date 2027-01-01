"use client";

import { formatMoney } from "@chatdukan/shared";
import type { CashflowBalances } from "@chatdukan/shared";
import { useLanguage, useTranslation } from "@chatdukan/shared/i18n";

/** "Money you have" for one currency (phase 288). Used by CashFlow and Home. */
export function MoneyCard({ balances: b }: { balances: CashflowBalances }) {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const money = (amountMinor: number) => formatMoney({ amount_minor: amountMinor, currency: b.currency }, language);
  return (
    <div className="flex flex-col gap-1 rounded-2xl border border-slate-200 p-4">
      <span className="text-xs text-slate-500">{t("cashflow.moneyYouHave")}</span>
      <strong className="text-3xl">{money(b.cash + b.bank + b.wallet)}</strong>
      <span className="text-xs text-slate-500">
        {t("cashflow.figure.cash")} {money(b.cash)} · {t("cashflow.figure.bank")} {money(b.bank)} · {t("cashflow.figure.wallet")} {money(b.wallet)}
      </span>
    </div>
  );
}
