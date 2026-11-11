"use client";

import { useCountries } from "@chatdukan/shared/hooks";
import { useErrorMessage, useLanguage, useTranslation } from "@chatdukan/shared/i18n";

export function CountryList() {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const errorMessage = useErrorMessage();
  const countries = useCountries();

  return (
    <section className="mt-6">
      <h2 className="text-sm font-medium text-slate-600">{t("countries.title")}</h2>
      {countries.isPending && <p className="mt-2 text-sm">{t("countries.loading")}</p>}
      {countries.isError && <p className="mt-2 text-sm">{errorMessage(countries.error)}</p>}
      {countries.isSuccess && (
        <ul className="mt-2 divide-y divide-slate-200 rounded border border-slate-200">
          {countries.data.countries.map((c) => (
            <li key={c.code} className="flex items-center justify-between gap-3 p-3 text-sm">
              <span>
                {language === "ur" || c.nameNative === c.nameEn ? c.nameNative : c.nameEn}
                <span className="ms-2 text-slate-500">{t(`countries.rollout.${c.rollout}`)}</span>
              </span>
              <span className={c.enabled ? "font-medium text-green-700" : "text-slate-500"}>
                {c.enabled ? t("countries.enabled") : t("countries.notEnabled")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
