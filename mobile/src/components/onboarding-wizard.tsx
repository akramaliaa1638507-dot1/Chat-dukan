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
import { Pressable, Text, TextInput, View } from "react-native";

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

  if (state.isPending)
    return <Text className="mt-6 text-sm text-slate-700">{t("shops.loading")}</Text>;
  if (state.isError)
    return <Text className="mt-6 text-sm text-red-700">{errorMessage(state.error)}</Text>;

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
    if (step === "ordering" && value["mode"] === "automatic") {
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

  const isLast = nextStep(step) === null;

  return (
    <View className="mt-6 rounded border border-slate-200 p-4">
      <Text className="text-lg font-semibold text-slate-900">{t("onboarding.title")}</Text>
      <Text className="mt-1 text-sm text-slate-600">
        {t("onboarding.progress", { current: stepNumber(step), total: ONBOARDING_STEPS.length })}
      </Text>
      <Text className="mt-4 text-sm font-medium text-slate-900">
        {t(`onboarding.steps.${step}.question`)}
      </Text>
      {isExplicitStep(step) && (
        <Text className="mt-1 text-sm text-slate-600">{t("onboarding.explicitNote")}</Text>
      )}

      <View className="mt-3 gap-2">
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
      </View>

      {problem && <Text className="mt-3 text-sm text-red-700">{problem}</Text>}
      {(save.isError || complete.isError) && (
        <Text className="mt-3 text-sm text-red-700">
          {errorMessage(save.error ?? complete.error)}
        </Text>
      )}

      <View className="mt-4 flex-row gap-2">
        <Pressable
          accessibilityRole="button"
          disabled={previousStep(step) === null || busy}
          onPress={() => goTo(previousStep(step))}
          className="rounded border border-slate-300 px-3 py-2"
          style={{ opacity: previousStep(step) === null || busy ? 0.5 : 1 }}
        >
          <Text className="text-sm text-slate-900">{t("onboarding.back")}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={next}
          className="rounded bg-slate-900 px-3 py-2"
          style={{ opacity: busy ? 0.5 : 1 }}
        >
          <Text className="text-sm text-white">
            {complete.isPending
              ? t("onboarding.finishing")
              : save.isPending
                ? t("onboarding.saving")
                : isLast
                  ? t("onboarding.finish")
                  : t("onboarding.next")}
          </Text>
        </Pressable>
      </View>
    </View>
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
        <Text className="text-sm text-slate-600">{t("onboarding.fields.dashboardLanguage")}</Text>
        {UI_LANGUAGES.map((l) => (
          <Option
            key={l.code}
            kind="radio"
            selected={value["dashboard_language"] === l.code}
            label={l.nameNative}
            onPress={() => setValue({ ...value, dashboard_language: l.code })}
          />
        ))}
        <Text className="mt-2 text-sm text-slate-600">
          {t("onboarding.fields.customerLanguages")}
        </Text>
        {allowed.map((code) => (
          <Option
            key={code}
            kind="check"
            selected={customer.includes(code)}
            label={
              language === "ur"
                ? (getLanguage(code)?.nameNative ?? code)
                : (getLanguage(code)?.nameEn ?? code)
            }
            onPress={() => setValue({ ...value, customer_languages: toggleChoice(customer, code) })}
          />
        ))}
      </>
    );
  }

  if (step === "currency") {
    return (
      <>
        {CURRENCIES.map((c) => (
          <Option
            key={c.code}
            kind="radio"
            selected={value["currency"] === c.code}
            label={`${c.code} ${c.nameEn}`}
            onPress={() => setValue({ currency: c.code })}
          />
        ))}
      </>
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
        {STEP_OPTIONS[step].map((o) => (
          <Option
            key={o}
            kind="check"
            selected={list.includes(o)}
            label={t(`onboarding.options.${o}`)}
            onPress={() => setValue({ [field]: toggleChoice(list, o, EXCLUSIVE_OPTION[step]) })}
          />
        ))}
        {step === "channels" && (
          <Text className="text-sm text-slate-600">{t("onboarding.fields.connectNote")}</Text>
        )}
        {step === "payments" && (
          <Text className="text-sm text-slate-600">{t("onboarding.fields.paymentNote")}</Text>
        )}
      </>
    );
  }

  if (step === "ai") {
    return (
      <>
        {STEP_OPTIONS.ai.map((o) => (
          <Option
            key={o}
            kind="radio"
            selected={value["provider"] === o}
            label={t(`onboarding.options.${o}`)}
            onPress={() => setValue({ provider: o })}
          />
        ))}
      </>
    );
  }

  if (step === "ordering") {
    const text =
      props.amountText ??
      (value["auto_limit_minor"]
        ? minorToMajorText(Number(value["auto_limit_minor"]), currency)
        : "");
    return (
      <>
        {(["automatic", "approval"] as const).map((m) => (
          <Option
            key={m}
            kind="radio"
            selected={value["mode"] === m}
            label={t(`onboarding.options.${m}`)}
            onPress={() =>
              setValue({
                mode: m,
                auto_limit_minor: m === "approval" ? null : (value["auto_limit_minor"] ?? null),
              })
            }
          />
        ))}
        {value["mode"] === "automatic" && (
          <View>
            <Text className="text-sm text-slate-600">
              {t("onboarding.fields.autoLimit", { currency })}
            </Text>
            <TextInput
              value={text}
              onChangeText={props.setAmountText}
              keyboardType="decimal-pad"
              className="mt-1 rounded border border-slate-300 p-2 text-slate-900"
            />
          </View>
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
          <View key={field} className="gap-1">
            <Text className="text-sm text-slate-600">{label}</Text>
            <View className="flex-row flex-wrap gap-2">
              {options.map((d) => (
                <Option
                  key={d}
                  kind="radio"
                  selected={value[field] === d}
                  label={t("privacy.days", { count: d })}
                  onPress={() => setValue({ ...value, [field]: d })}
                />
              ))}
            </View>
          </View>
        ))}
        <Text className="text-sm text-slate-600">{t("privacy.orderNote")}</Text>
      </>
    );
  }

  // terms: both boxes start unticked and are never ticked for the merchant
  return (
    <>
      <Option
        kind="check"
        selected={value["terms"] === true}
        label={t("onboarding.fields.terms")}
        onPress={() => setValue({ ...value, terms: value["terms"] !== true })}
      />
      <Option
        kind="check"
        selected={value["privacy"] === true}
        label={t("onboarding.fields.privacy")}
        onPress={() => setValue({ ...value, privacy: value["privacy"] !== true })}
      />
      <Text className="text-sm text-slate-600">{t("onboarding.fields.draftNote")}</Text>
    </>
  );
}

function Option({
  kind,
  selected,
  label,
  onPress,
}: {
  kind: "radio" | "check";
  selected: boolean;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={kind === "radio" ? "radio" : "checkbox"}
      accessibilityState={{ selected, checked: selected }}
      onPress={onPress}
      className={`flex-row items-center gap-2 rounded border px-3 py-2 ${selected ? "border-slate-900 bg-slate-100" : "border-slate-300"}`}
    >
      <Text className="text-sm text-slate-900">
        {selected ? (kind === "radio" ? "◉" : "☑") : kind === "radio" ? "○" : "☐"}
      </Text>
      <Text className="flex-1 text-sm text-slate-900">{label}</Text>
    </Pressable>
  );
}
