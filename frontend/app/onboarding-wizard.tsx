"use client";

import {
  AI_MEMORY_DAYS,
  CHOICE_FIELD,
  CURRENCIES,
  EXCLUSIVE_OPTION,
  ONBOARDING_STEPS,
  RETENTION_CHAT_DAYS,
  RETENTION_MEDIA_DAYS,
  STEP_OPTIONS,
  UI_LANGUAGES,
  emptyAnswer,
  firstOpenStep,
  getCountry,
  getLanguage,
  isExplicitStep,
  majorTextToMinor,
  minorToMajorText,
  nextStep,
  previousStep,
  stepNumber,
  toggleChoice,
  validateOnboardingAnswer,
} from "@chatdukan/shared";
import type { OnboardingStep, ShopMembership } from "@chatdukan/shared";
import {
  useActiveShop,
  useCompleteOnboarding,
  useOnboarding,
  useSaveOnboardingStep,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useLanguage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

/** Shown instead of the normal screens while the active shop is still being set up and the person may change settings. */
export function OnboardingGate() {
  const { activeShop } = useActiveShop();
  if (
    !activeShop ||
    activeShop.status !== "onboarding" ||
    !activeShop.permissions.includes("settings.write")
  )
    return null;
  return <OnboardingWizard shop={activeShop} />;
}

type Draft = Record<string, unknown>;

function OnboardingWizard({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const state = useOnboarding(shop.id);
  const save = useSaveOnboardingStep(shop.id);
  const complete = useCompleteOnboarding(shop.id);
  const [chosen, setChosen] = useState<OnboardingStep | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [amountText, setAmountText] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (state.isPending) return <p className="mt-6 text-sm">{t("shops.loading")}</p>;
  if (state.isError) {
    return (
      <p role="alert" className="mt-6 text-sm text-red-700">
        {errorMessage(state.error)}
      </p>
    );
  }

  const data = state.data;
  const last = ONBOARDING_STEPS[ONBOARDING_STEPS.length - 1] as OnboardingStep;
  const step: OnboardingStep = chosen ?? firstOpenStep(data.answers) ?? last;
  const ctx = {
    country: shop.business_country,
    currency: shop.default_currency,
    language: shop.default_language,
  };
  const value = (drafts[step] ??
    (data.answers[step] as Draft | undefined) ??
    (data.defaults[step] as Draft | null | undefined) ??
    emptyAnswer(step)) as Draft;
  const answeredCurrency =
    (
      (drafts["currency"] ?? data.answers["currency"] ?? data.defaults["currency"]) as
        { currency?: string } | undefined
    )?.currency ?? shop.default_currency;
  const busy = save.isPending || complete.isPending;

  function setValue(next: Draft) {
    setProblem(null);
    setDrafts((d) => ({ ...d, [step]: next }));
  }

  function goTo(s: OnboardingStep | null) {
    if (!s) return;
    setProblem(null);
    setAmountText(null);
    setChosen(s);
  }

  function next() {
    let answer: Draft = value;
    if (step === "ordering" && (value["mode"] as string) === "automatic") {
      const minor = majorTextToMinor(
        amountText ?? minorToMajorText(Number(value["auto_limit_minor"] ?? 0), answeredCurrency),
        answeredCurrency,
      );
      if (minor === null) {
        setProblem(t("onboarding.amountInvalid"));
        return;
      }
      answer = { ...value, auto_limit_minor: minor };
    }
    const checked = validateOnboardingAnswer(step, answer, ctx);
    if (!checked.ok) {
      setProblem(t("onboarding.needsAnswer"));
      return;
    }
    save.mutate(
      { step, answer: checked.value },
      {
        onSuccess: () => {
          const n = nextStep(step);
          if (n) goTo(n);
          else complete.mutate();
        },
      },
    );
  }

  const first = previousStep(step) === null;
  const isLast = nextStep(step) === null;

  return (
    <section className="mt-6 rounded border border-slate-200 p-4 text-sm" aria-live="polite">
      <h2 className="text-lg font-semibold">{t("onboarding.title")}</h2>
      <p className="mt-1 text-slate-600">
        {t("onboarding.progress", { current: stepNumber(step), total: ONBOARDING_STEPS.length })}
      </p>
      <h3 className="mt-4 font-medium">{t(`onboarding.steps.${step}.question`)}</h3>
      {isExplicitStep(step) && (
        <p className="mt-1 text-slate-600">{t("onboarding.explicitNote")}</p>
      )}

      <div className="mt-3 flex flex-col gap-3">
        <StepFields
          step={step}
          value={value}
          setValue={setValue}
          shop={shop}
          currency={answeredCurrency}
          amountText={amountText}
          setAmountText={(v) => {
            setProblem(null);
            setAmountText(v);
          }}
        />
      </div>

      {problem && (
        <p role="alert" className="mt-3 text-red-700">
          {problem}
        </p>
      )}
      {(save.isError || complete.isError) && (
        <p role="alert" className="mt-3 text-red-700">
          {errorMessage(save.error ?? complete.error)}
        </p>
      )}

      <div className="mt-4 flex gap-2">
        <button
          type="button"
          disabled={first || busy}
          onClick={() => goTo(previousStep(step))}
          className="rounded border border-slate-300 px-3 py-1 disabled:opacity-50"
        >
          {t("onboarding.back")}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={next}
          className="rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50"
        >
          {complete.isPending
            ? t("onboarding.finishing")
            : save.isPending
              ? t("onboarding.saving")
              : isLast
                ? t("onboarding.finish")
                : t("onboarding.next")}
        </button>
      </div>
    </section>
  );
}

export function StepFields(props: {
  step: OnboardingStep;
  value: Draft;
  setValue: (v: Draft) => void;
  shop: ShopMembership;
  currency: string;
  amountText: string | null;
  setAmountText: (v: string) => void;
}) {
  const { step, value, setValue, shop, currency } = props;
  const { t } = useTranslation();
  const { language } = useLanguage();

  if (step === "languages") {
    const allowed = getCountry(shop.business_country)?.languages ?? [];
    const customer = (value["customer_languages"] as string[]) ?? [];
    return (
      <>
        <label className="flex flex-col gap-1">
          {t("onboarding.fields.dashboardLanguage")}
          <select
            value={String(value["dashboard_language"])}
            onChange={(e) => setValue({ ...value, dashboard_language: e.target.value })}
            className="rounded border border-slate-300 px-2 py-1"
          >
            {UI_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.nameNative}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="flex flex-col gap-1">
          <legend>{t("onboarding.fields.customerLanguages")}</legend>
          {allowed.map((code) => (
            <Check
              key={code}
              checked={customer.includes(code)}
              onChange={() =>
                setValue({ ...value, customer_languages: toggleChoice(customer, code) })
              }
              label={
                language === "ur"
                  ? (getLanguage(code)?.nameNative ?? code)
                  : (getLanguage(code)?.nameEn ?? code)
              }
            />
          ))}
        </fieldset>
      </>
    );
  }

  if (step === "currency") {
    return (
      <select
        value={String(value["currency"])}
        onChange={(e) => setValue({ currency: e.target.value })}
        className="rounded border border-slate-300 px-2 py-1"
      >
        {CURRENCIES.map((c) => (
          <option key={c.code} value={c.code}>
            {c.code} {c.nameEn}
          </option>
        ))}
      </select>
    );
  }

  if (
    step === "channels" ||
    step === "payments" ||
    step === "delivery" ||
    step === "notifications"
  ) {
    const field = CHOICE_FIELD[step];
    const list = (value[field] as string[]) ?? [];
    return (
      <>
        <fieldset className="flex flex-col gap-1">
          {STEP_OPTIONS[step].map((o) => (
            <Check
              key={o}
              checked={list.includes(o)}
              onChange={() => setValue({ [field]: toggleChoice(list, o, EXCLUSIVE_OPTION[step]) })}
              label={t(`onboarding.options.${o}`)}
            />
          ))}
        </fieldset>
        {step === "channels" && (
          <p className="text-slate-600">{t("onboarding.fields.connectNote")}</p>
        )}
        {step === "payments" && (
          <p className="text-slate-600">{t("onboarding.fields.paymentNote")}</p>
        )}
      </>
    );
  }

  if (step === "ai") {
    return (
      <fieldset className="flex flex-col gap-1">
        {STEP_OPTIONS.ai.map((o) => (
          <label key={o} className="flex items-center gap-2">
            <input
              type="radio"
              name="ai-provider"
              checked={value["provider"] === o}
              onChange={() => setValue({ provider: o })}
            />
            {t(`onboarding.options.${o}`)}
          </label>
        ))}
      </fieldset>
    );
  }

  if (step === "ordering") {
    const automatic = value["mode"] === "automatic";
    const text =
      props.amountText ??
      (value["auto_limit_minor"]
        ? minorToMajorText(Number(value["auto_limit_minor"]), currency)
        : "");
    return (
      <>
        {(["automatic", "approval"] as const).map((m) => (
          <label key={m} className="flex items-center gap-2">
            <input
              type="radio"
              name="order-mode"
              checked={value["mode"] === m}
              onChange={() =>
                setValue({
                  mode: m,
                  auto_limit_minor: m === "approval" ? null : (value["auto_limit_minor"] ?? null),
                })
              }
            />
            {t(`onboarding.options.${m}`)}
          </label>
        ))}
        {automatic && (
          <label className="flex flex-col gap-1">
            {t("onboarding.fields.autoLimit", { currency })}
            <input
              inputMode="decimal"
              value={text}
              onChange={(e) => props.setAmountText(e.target.value)}
              className="rounded border border-slate-300 px-2 py-1"
            />
          </label>
        )}
      </>
    );
  }

  if (step === "retention") {
    const rows: { field: string; label: string; options: readonly number[] }[] = [
      { field: "retention_chat_days", label: t("privacy.chatDays"), options: RETENTION_CHAT_DAYS },
      {
        field: "retention_media_days",
        label: t("privacy.mediaDays"),
        options: RETENTION_MEDIA_DAYS,
      },
      { field: "ai_memory_days", label: t("privacy.aiMemoryDays"), options: AI_MEMORY_DAYS },
    ];
    return (
      <>
        {rows.map(({ field, label, options }) => (
          <label key={field} className="flex flex-col gap-1">
            {label}
            <select
              value={Number(value[field])}
              onChange={(e) => setValue({ ...value, [field]: Number(e.target.value) })}
              className="rounded border border-slate-300 px-2 py-1"
            >
              {options.map((d) => (
                <option key={d} value={d}>
                  {t("privacy.days", { count: d })}
                </option>
              ))}
            </select>
          </label>
        ))}
        <p className="text-slate-600">{t("privacy.orderNote")}</p>
      </>
    );
  }

  // terms: both boxes start unticked and are never ticked for the merchant
  return (
    <>
      <Check
        checked={value["terms"] === true}
        onChange={() => setValue({ ...value, terms: value["terms"] !== true })}
        label={t("onboarding.fields.terms")}
      />
      <Check
        checked={value["privacy"] === true}
        onChange={() => setValue({ ...value, privacy: value["privacy"] !== true })}
        label={t("onboarding.fields.privacy")}
      />
      <p className="text-slate-600">{t("onboarding.fields.draftNote")}</p>
    </>
  );
}

function Check({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={checked} onChange={onChange} />
      {label}
    </label>
  );
}
