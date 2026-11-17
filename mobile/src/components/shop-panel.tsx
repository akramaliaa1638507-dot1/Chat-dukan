import {
  getCountry,
  newIdempotencyKey,
  timezoneChoices,
  validateCreateShopForm,
} from "@chatdukan/shared";
import { useActiveShop, useCountries, useCreateShop } from "@chatdukan/shared/hooks";
import { useErrorMessage, useLanguage, useTranslation } from "@chatdukan/shared/i18n";
import { useRef, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

export function ShopPanel() {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const errorMessage = useErrorMessage();
  const { isLoading, isError, error, shops, activeShop, setActiveShopId } = useActiveShop();

  return (
    <View className="mt-6 rounded border border-slate-200 p-4">
      <Text className="text-sm font-medium text-slate-900">{t("shops.title")}</Text>
      {isLoading && <Text className="mt-2 text-sm text-slate-700">{t("shops.loading")}</Text>}
      {isError && <Text className="mt-2 text-sm text-red-700">{errorMessage(error)}</Text>}
      {!isLoading && !isError && shops.length === 0 && (
        <Text className="mt-2 text-sm text-slate-600">{t("shops.none")}</Text>
      )}
      {shops.length > 0 && (
        <View className="mt-2 rounded border border-slate-200">
          {shops.map((shop) => {
            const isActive = activeShop?.id === shop.id;
            const country = getCountry(shop.business_country);
            return (
              <View
                key={shop.id}
                className="flex-row items-center justify-between gap-3 border-b border-slate-200 p-3"
              >
                <View className="flex-1">
                  <Text className="text-sm text-slate-900">
                    <Text className="font-medium">{shop.name}</Text>
                    {"  "}
                    <Text className="text-slate-500">{t(`shops.status.${shop.status}`)}</Text>
                  </Text>
                  <Text className="mt-1 text-sm text-slate-600">
                    {t("shops.role", {
                      role: t(`shops.roles.${shop.role_key}`, { defaultValue: shop.role_key }),
                    })}
                    {" · "}
                    {language === "ur" ? country?.nameNative : country?.nameEn}
                  </Text>
                </View>
                {isActive ? (
                  <Text className="text-sm font-medium text-green-700">{t("shops.active")}</Text>
                ) : (
                  <Pressable
                    onPress={() => setActiveShopId(shop.id)}
                    accessibilityRole="button"
                    className="rounded border border-slate-300 px-3 py-1"
                  >
                    <Text className="text-sm text-slate-900">{t("shops.switchTo")}</Text>
                  </Pressable>
                )}
              </View>
            );
          })}
        </View>
      )}
      <CreateShopForm />
    </View>
  );
}

function Choice(props: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={props.onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: props.selected }}
      className={`rounded border px-3 py-2 ${props.selected ? "border-slate-900" : "border-slate-300"}`}
    >
      <Text className="text-sm text-slate-900">{props.label}</Text>
    </Pressable>
  );
}

function CreateShopForm() {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const errorMessage = useErrorMessage();
  const { setActiveShopId } = useActiveShop();
  const countries = useCountries();
  const create = useCreateShop();
  // One key per attempt: a double tap or a retry returns the same shop. A new key after success (brief item 23).
  const idempotencyKey = useRef(newIdempotencyKey());
  const [name, setName] = useState("");
  const [country, setCountry] = useState<string | null>(null);
  const [timezone, setTimezone] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<"name" | "country" | "timezone" | null>(null);

  const enabled = countries.data?.countries.filter((c) => c.enabled) ?? [];
  // Preselect the only enabled country, so the merchant does not have to tap (brief 3.8).
  const selectedCountry = country ?? (enabled.length === 1 ? (enabled[0]?.code ?? null) : null);
  const zones = selectedCountry ? timezoneChoices(selectedCountry) : null;

  function submit() {
    const result = validateCreateShopForm({ name, country: selectedCountry, timezone });
    if (!result.ok) {
      setFieldError(result.field);
      return;
    }
    setFieldError(null);
    create.mutate(
      { body: result.value, idempotencyKey: idempotencyKey.current },
      {
        onSuccess: (shop) => {
          idempotencyKey.current = newIdempotencyKey();
          setActiveShopId(shop.id);
          setName("");
        },
      },
    );
  }

  return (
    <View className="mt-4 gap-3">
      <Text className="text-sm font-medium text-slate-900">{t("shops.createTitle")}</Text>
      <View>
        <Text className="text-sm text-slate-600">{t("shops.name")}</Text>
        <TextInput
          value={name}
          onChangeText={setName}
          maxLength={80}

          className="mt-1 rounded border border-slate-300 p-2 text-slate-900"
        />
        {fieldError === "name" && (
          <Text className="text-sm text-red-700">{t("shops.nameRule")}</Text>
        )}
      </View>
      <View>
        <Text className="text-sm text-slate-600">{t("shops.country")}</Text>
        {countries.isSuccess && enabled.length === 0 && (
          <Text className="mt-1 text-sm text-slate-700">{t("shops.noCountries")}</Text>
        )}
        <View className="mt-1 flex-row flex-wrap gap-2">
          {enabled.map((c) => (
            <Choice
              key={c.code}
              label={language === "ur" ? c.nameNative : c.nameEn}
              selected={selectedCountry === c.code}
              onPress={() => {
                setCountry(c.code);
                setTimezone(null);
              }}
            />
          ))}
        </View>
        {fieldError === "country" && (
          <Text className="text-sm text-red-700">{t("shops.countryRule")}</Text>
        )}
      </View>
      {zones && zones.defaultZone === null && zones.zones.length > 1 && (
        <View>
          <Text className="text-sm text-slate-600">{t("shops.timezone")}</Text>
          <View className="mt-1 flex-row flex-wrap gap-2">
            {zones.zones.map((z) => (
              <Choice key={z} label={z} selected={timezone === z} onPress={() => setTimezone(z)} />
            ))}
          </View>
          {fieldError === "timezone" && (
            <Text className="text-sm text-red-700">{t("errors.timezone_required")}</Text>
          )}
        </View>
      )}
      {create.isError && <Text className="text-sm text-red-700">{errorMessage(create.error)}</Text>}
      <Pressable
        onPress={submit}
        disabled={create.isPending}
        accessibilityRole="button"
        className={`self-start rounded border border-slate-300 px-3 py-2 ${create.isPending ? "opacity-50" : ""}`}
      >
        <Text className="text-sm text-slate-900">
          {create.isPending ? t("shops.creating") : t("shops.create")}
        </Text>
      </Pressable>
    </View>
  );
}
