"use client";

import { getCountry, orderingFromDraft, validateOnboardingAnswer } from "@chatdukan/shared";
import type { OnboardingStep, ShopMembership, UpdateSettingsRequest } from "@chatdukan/shared";
import { useActiveShop, useSettings, useUpdateSettings } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { StepFields } from "./onboarding-wizard";

type Section = "languages" | "ordering" | "delivery" | "ai" | "notifications";
const SECTIONS: Section[] = ["languages", "ordering", "delivery", "ai", "notifications"];

/** Shop settings for people with settings.write. While the shop is still in setup the wizard is shown instead. */
export function SettingsPanel() {
  const { activeShop } = useActiveShop();
  if (
    !activeShop ||
    activeShop.status === "onboarding" ||
    !activeShop.permissions.includes("settings.write")
  )
    return null;
  return <SettingsForm shop={activeShop} />;
}

function SettingsForm({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const settings = useSettings(shop.id);
  const update = useUpdateSettings(shop.id);
  const [drafts, setDrafts] = useState<Record<string, Record<string, unknown>>>({});
  const [amount, setAmount] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [timezone, setTimezone] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (settings.isPending) return <p className="mt-6 text-sm">{t("settings.loading")}</p>;
  if (settings.isError) {
    return (
      <p role="alert" className="mt-6 text-sm text-red-700">
        {errorMessage(settings.error)}
      </p>
    );
  }
  const data = settings.data;
  const ctx = {
    country: shop.business_country,
    currency: data.business.currency,
    language: shop.default_language,
  };

  function send(key: string, body: UpdateSettingsRequest, after: () => void) {
    setProblem(null);
    setSaved(null);
    update.mutate(body, {
      onSuccess: () => {
        after();
        setSaved(key);
      },
    });
  }

  function saveSection(section: Section) {
    const draft = drafts[section] ?? (data[section] as unknown as Record<string, unknown>);
    let answer: unknown = draft;
    if (section === "ordering") {
      const o = orderingFromDraft(
        draft as { mode?: unknown; auto_limit_minor?: unknown },
        amount,
        data.business.currency,
      );
      if (!o.ok) {
        setProblem(t("onboarding.amountInvalid"));
        return;
      }
      answer = o.value;
    }
    const checked = validateOnboardingAnswer(section as OnboardingStep, answer, ctx);
    if (!checked.ok) {
      setProblem(t("onboarding.needsAnswer"));
      return;
    }
    send(section, { [section]: checked.value } as UpdateSettingsRequest, () => {
      setDrafts((d) => {
        const { [section]: _gone, ...rest } = d;
        return rest;
      });
      setAmount(null);
    });
  }

  function saveBusiness() {
    const body: NonNullable<UpdateSettingsRequest["business"]> = {};
    if (name !== null && name.trim() !== data.business.name) body.name = name.trim();
    if (timezone !== null && timezone !== data.business.timezone) body.timezone = timezone;
    if (Object.keys(body).length === 0) return;
    send("business", { business: body }, () => {
      setName(null);
      setTimezone(null);
    });
  }

  const zones = getCountry(shop.business_country)?.timezones ?? [data.business.timezone];

  return (
    <section className="mt-6 flex flex-col gap-5 rounded border border-slate-200 p-4 text-sm">
      <h2 className="text-lg font-semibold">{t("settings.title")}</h2>
      {!data.customized && <p className="text-slate-600">{t("settings.defaultsNote")}</p>}

      <div className="flex flex-col gap-2">
        <h3 className="font-medium">{t("settings.sections.business")}</h3>
        <label className="flex flex-col gap-1">
          {t("settings.fields.name")}
          <input
            value={name ?? data.business.name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            className="rounded border border-slate-300 px-2 py-1"
          />
        </label>
        <p>
          {t("settings.fields.country")}: {data.business.business_country}{" "}
          <span className="text-slate-600">({t("settings.fields.countryNote")})</span>
        </p>
        <label className="flex flex-col gap-1">
          {t("settings.fields.timezone")}
          <select
            value={timezone ?? data.business.timezone}
            onChange={(e) => setTimezone(e.target.value)}
            className="rounded border border-slate-300 px-2 py-1"
          >
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
        </label>
        <p>
          {t("settings.fields.currency")}: {data.business.currency}{" "}
          {!data.editable.currency && (
            <span className="text-slate-600">({t("settings.fields.currencyLocked")})</span>
          )}
        </p>
        <button
          type="button"
          disabled={update.isPending}
          onClick={saveBusiness}
          className="self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50"
        >
          {update.isPending ? t("settings.saving") : t("settings.save")}
        </button>
        {saved === "business" && <p className="text-green-700">{t("settings.saved")}</p>}
      </div>

      {SECTIONS.map((section) => (
        <div key={section} className="flex flex-col gap-2">
          <h3 className="font-medium">{t(`onboarding.steps.${section}.title`)}</h3>
          <StepFields
            step={section}
            value={
              (drafts[section] ?? (data[section] as unknown as Record<string, unknown>)) as Record<
                string,
                unknown
              >
            }
            setValue={(v) => {
              setSaved(null);
              setProblem(null);
              setDrafts((d) => ({ ...d, [section]: v }));
            }}
            shop={shop}
            currency={data.business.currency}
            amountText={section === "ordering" ? amount : null}
            setAmountText={(v) => {
              setProblem(null);
              setAmount(v);
            }}
          />
          <button
            type="button"
            disabled={update.isPending}
            onClick={() => saveSection(section)}
            className="self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50"
          >
            {update.isPending ? t("settings.saving") : t("settings.save")}
          </button>
          {saved === section && <p className="text-green-700">{t("settings.saved")}</p>}
          {section === "ai" && (
            <div className="rounded border border-dashed border-slate-300 p-2 text-slate-600">
              <p className="font-medium">{t("settings.assistant.title")}</p>
              <p>{t("settings.assistant.reserved")}</p>
            </div>
          )}
        </div>
      ))}

      {problem && (
        <p role="alert" className="text-red-700">
          {problem}
        </p>
      )}
      {update.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(update.error)}
        </p>
      )}
    </section>
  );
}
