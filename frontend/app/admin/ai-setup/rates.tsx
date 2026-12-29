"use client";

import { microToInput, priceToMicro } from "@chatdukan/shared";
import { useAdminFxRates, useSetAdminFxRate } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Result, Text, button } from "./fields";

/** Phase 271: model prices are in USD, shop budgets are not. Without a rate for its currency a shop gets no AI reply. */
export function Rates() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const rates = useAdminFxRates();
  const save = useSetAdminFxRate();
  const [currency, setCurrency] = useState("PKR");
  const [rate, setRate] = useState("");
  const [reason, setReason] = useState("");
  const code = currency.trim().toUpperCase();
  const micro = priceToMicro(rate);
  const ready = /^[A-Z]{3}$/.test(code) && code !== "USD" && micro !== null && micro > 0 && reason.trim() !== "";
  return (
    <section className="mt-6 border-t border-slate-200 pt-3">
      <h2 className="font-semibold">{t("adminAiSetup.rates")}</h2>
      <p className="mt-1">{t("adminAiSetup.ratesNote")}</p>
      {rates.isError && <p role="alert" className="text-red-700">{errorMessage(rates.error)}</p>}
      <ul>
        {rates.data?.rates.map((r) => <li key={r.currency} dir="ltr">1 USD = {microToInput(r.per_usd_micro)} {r.currency}</li>)}
      </ul>
      <Text label={t("adminAiSetup.currency")} max={3} value={currency} onChange={setCurrency} />
      <Text label={t("adminAiSetup.perUsd")} decimal value={rate} onChange={setRate} />
      <Text label={t("adminAiSetup.reason")} max={300} value={reason} onChange={setReason} />
      <button type="button" className={button} disabled={save.isPending || !ready} onClick={() => micro !== null && save.mutate({ currency: code, per_usd_micro: micro, reason: reason.trim() })}>{t("adminAiSetup.saveRate")}</button>
      <Result done={save.isSuccess} error={save.error} />
    </section>
  );
}
