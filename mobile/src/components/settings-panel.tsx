import { getCountry, orderingFromDraft, validateOnboardingAnswer } from "@chatdukan/shared";
import type { OnboardingStep, ShopMembership, UpdateSettingsRequest } from "@chatdukan/shared";
import { useActiveShop, useSettings, useUpdateSettings } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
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

function SaveButton({
  busy,
  onPress,
  label,
  busyLabel,
}: {
  busy: boolean;
  onPress: () => void;
  label: string;
  busyLabel: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={busy}
      onPress={onPress}
      className="self-start rounded bg-slate-900 px-3 py-2"
      style={{ opacity: busy ? 0.5 : 1 }}
    >
      <Text className="text-sm text-white">{busy ? busyLabel : label}</Text>
    </Pressable>
  );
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

  if (settings.isPending)
    return <Text className="mt-6 text-sm text-slate-700">{t("settings.loading")}</Text>;
  if (settings.isError)
    return <Text className="mt-6 text-sm text-red-700">{errorMessage(settings.error)}</Text>;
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
  const busy = update.isPending;

  return (
    <View className="mt-6 gap-5 rounded border border-slate-200 p-4">
      <Text className="text-lg font-semibold text-slate-900">{t("settings.title")}</Text>
      {!data.customized && (
        <Text className="text-sm text-slate-600">{t("settings.defaultsNote")}</Text>
      )}

      <View className="gap-2">
        <Text className="text-sm font-medium text-slate-900">
          {t("settings.sections.business")}
        </Text>
        <Text className="text-sm text-slate-600">{t("settings.fields.name")}</Text>
        <TextInput
          value={name ?? data.business.name}
          onChangeText={setName}
          maxLength={80}
          className="rounded border border-slate-300 p-2 text-slate-900"
        />
        <Text className="text-sm text-slate-900">
          {t("settings.fields.country")}: {data.business.business_country} (
          {t("settings.fields.countryNote")})
        </Text>
        <Text className="text-sm text-slate-600">{t("settings.fields.timezone")}</Text>
        <View className="flex-row flex-wrap gap-2">
          {zones.map((z) => {
            const selected = (timezone ?? data.business.timezone) === z;
            return (
              <Pressable
                key={z}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                onPress={() => setTimezone(z)}
                className={`rounded border px-3 py-2 ${selected ? "border-slate-900 bg-slate-100" : "border-slate-300"}`}
              >
                <Text className="text-sm text-slate-900">{z}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text className="text-sm text-slate-900">
          {t("settings.fields.currency")}: {data.business.currency}{" "}
          {!data.editable.currency ? `(${t("settings.fields.currencyLocked")})` : ""}
        </Text>
        <SaveButton
          busy={busy}
          onPress={saveBusiness}
          label={t("settings.save")}
          busyLabel={t("settings.saving")}
        />
        {saved === "business" && (
          <Text className="text-sm text-green-700">{t("settings.saved")}</Text>
        )}
      </View>

      {SECTIONS.map((section) => (
        <View key={section} className="gap-2">
          <Text className="text-sm font-medium text-slate-900">
            {t(`onboarding.steps.${section}.title`)}
          </Text>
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
          <SaveButton
            busy={busy}
            onPress={() => saveSection(section)}
            label={t("settings.save")}
            busyLabel={t("settings.saving")}
          />
          {saved === section && (
            <Text className="text-sm text-green-700">{t("settings.saved")}</Text>
          )}
          {section === "ai" && (
            <View className="rounded border border-dashed border-slate-300 p-2">
              <Text className="text-sm font-medium text-slate-600">
                {t("settings.assistant.title")}
              </Text>
              <Text className="text-sm text-slate-600">{t("settings.assistant.reserved")}</Text>
            </View>
          )}
        </View>
      ))}

      {problem && <Text className="text-sm text-red-700">{problem}</Text>}
      {update.isError && <Text className="text-sm text-red-700">{errorMessage(update.error)}</Text>}
    </View>
  );
}
