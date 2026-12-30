"use client";

import { getCountry, newIdempotencyKey, timezoneChoices, validateCreateShopForm } from "@chatdukan/shared";
import { useActiveShop, useCountries, useCreateShop, useStartCashflowOnly } from "@chatdukan/shared/hooks";
import { useErrorMessage, useLanguage, useTranslation } from "@chatdukan/shared/i18n";
import { useRef, useState } from "react";
import type { FormEvent } from "react";

export function ShopPanel() {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const errorMessage = useErrorMessage();
  const { isLoading, isError, error, shops, activeShop, setActiveShopId } = useActiveShop();

  return (
    <section className="mt-6 rounded border border-slate-200 p-4 text-sm">
      <h2 className="font-medium">{t("shops.title")}</h2>
      {isLoading && <p className="mt-2">{t("shops.loading")}</p>}
      {isError && <p className="mt-2 text-red-700">{errorMessage(error)}</p>}
      {!isLoading && !isError && shops.length === 0 && <p className="mt-2 text-slate-600">{t("shops.none")}</p>}
      {shops.length > 0 && (
        <ul className="mt-2 divide-y divide-slate-200 rounded border border-slate-200">
          {shops.map((shop) => {
            const isActive = activeShop?.id === shop.id;
            return (
              <li key={shop.id} className="flex items-center justify-between gap-3 p-3">
                <span>
                  <span className="font-medium">{shop.name}</span>
                  <span className="ms-2 text-slate-500">{t(`shops.status.${shop.status}`)}</span>
                  <span className="mt-1 block text-slate-600">
                    {t("shops.role", { role: t(`shops.roles.${shop.role_key}`, { defaultValue: shop.role_key }) })}
                    {" · "}
                    {language === "ur" ? getCountry(shop.business_country)?.nameNative : getCountry(shop.business_country)?.nameEn}
                  </span>
                </span>
                {isActive ? (
                  <span className="font-medium text-green-700">{t("shops.active")}</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveShopId(shop.id)}
                    className="rounded border border-slate-300 px-3 py-1"
                  >
                    {t("shops.switchTo")}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <CreateShopForm />
    </section>
  );
}

function CreateShopForm() {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const errorMessage = useErrorMessage();
  const { setActiveShopId } = useActiveShop();
  const countries = useCountries();
  const create = useCreateShop();
  const startCashflow = useStartCashflowOnly();
  const [cashflowOnly, setCashflowOnly] = useState(false);
  // One key per attempt: a double tap or a retry returns the same shop. A new key after success (brief item 23).
  const idempotencyKey = useRef(newIdempotencyKey());
  const [name, setName] = useState("");
  const [country, setCountry] = useState<string | null>(null);
  const [timezone, setTimezone] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<"name" | "country" | "timezone" | null>(null);

  const enabled = countries.data?.countries.filter((c) => c.enabled) ?? [];
  // Preselect the only enabled country, so "Next" works without extra taps (brief 3.8).
  const selectedCountry = country ?? (enabled.length === 1 ? (enabled[0]?.code ?? null) : null);
  const zones = selectedCountry ? timezoneChoices(selectedCountry) : null;

  function submit(event: FormEvent) {
    event.preventDefault();
    const result = validateCreateShopForm({ name, country: selectedCountry, timezone });
    if (!result.ok) {
      setFieldError(result.field);
      return;
    }
    setFieldError(null);
    create.mutate({ body: result.value, idempotencyKey: idempotencyKey.current }, {
      onSuccess: (shop) => {
        idempotencyKey.current = newIdempotencyKey();
        setActiveShopId(shop.id);
        setName("");
        if (cashflowOnly) startCashflow.mutate(shop.id);
      },
    });
  }

  return (
    <form onSubmit={submit} className="mt-4 space-y-3" noValidate>
      <h3 className="font-medium">{t("shops.createTitle")}</h3>
      <label className="flex gap-2">
        <input type="checkbox" checked={cashflowOnly} onChange={(e) => setCashflowOnly(e.target.checked)} />
        {t("cashflow.onlyChoice")}
      </label>
      {startCashflow.error && <p role="alert" className="text-red-700">{errorMessage(startCashflow.error)}</p>}
      <label className="block">
        <span className="text-slate-600">{t("shops.name")}</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          autoComplete="organization"
          className="mt-1 block w-full rounded border border-slate-300 p-2"
        />
        {fieldError === "name" && <span className="text-red-700">{t("shops.nameRule")}</span>}
      </label>
      <label className="block">
        <span className="text-slate-600">{t("shops.country")}</span>
        {countries.isSuccess && enabled.length === 0 && <span className="mt-1 block">{t("shops.noCountries")}</span>}
        {enabled.length > 0 && (
          <select
            value={selectedCountry ?? ""}
            onChange={(e) => {
              setCountry(e.target.value || null);
              setTimezone(null);
            }}
            className="mt-1 block w-full rounded border border-slate-300 p-2"
          >
            <option value="">-</option>
            {enabled.map((c) => (
              <option key={c.code} value={c.code}>
                {language === "ur" ? c.nameNative : c.nameEn}
              </option>
            ))}
          </select>
        )}
        {fieldError === "country" && <span className="text-red-700">{t("shops.countryRule")}</span>}
      </label>
      {zones && zones.defaultZone === null && zones.zones.length > 1 && (
        <label className="block">
          <span className="text-slate-600">{t("shops.timezone")}</span>
          <select
            value={timezone ?? ""}
            onChange={(e) => setTimezone(e.target.value || null)}
            className="mt-1 block w-full rounded border border-slate-300 p-2"
          >
            <option value="">-</option>
            {zones.zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
          {fieldError === "timezone" && <span className="text-red-700">{t("errors.timezone_required")}</span>}
        </label>
      )}
      {create.isError && <p className="text-red-700">{errorMessage(create.error)}</p>}
      <button
        type="submit"
        disabled={create.isPending}
        className="rounded border border-slate-300 px-3 py-1 disabled:opacity-50"
      >
        {create.isPending ? t("shops.creating") : t("shops.create")}
      </button>
    </form>
  );
}
