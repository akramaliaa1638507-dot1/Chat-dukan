import { visibleNavItems } from "@chatdukan/shared";
import type { NavKey } from "@chatdukan/shared";
import { useActiveShop, useAuth } from "@chatdukan/shared/hooks";
import { PRODUCT_NAME } from "@chatdukan/shared";
import { useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { AccountPanel } from "./account-panel";
import { LanguageSwitcher } from "./language-switcher";
import { InventoryPanel } from "./inventory-panel";
import { MfaPanel } from "./mfa-panel";
import { OnboardingGate } from "./onboarding-wizard";
import { ProductsPanel } from "./product-panel";
import { SettingsPanel } from "./settings-panel";
import { ShopPanel } from "./shop-panel";

/**
 * The frame of the signed-in app (phase 12): a header with the shop name, the screen, and a bar of places at the bottom.
 * Places come from the same list as the web menu (shared navigation model). Layout uses start and end only, so the
 * `direction` style of DirectionView mirrors it for Urdu (untested on a device, brief item 16). The current place is plain
 * state, not a router: the back button leaves the app. A router can replace this later without touching the screens.
 */
export function MobileShell() {
  const { t } = useTranslation();
  const { signOut } = useAuth();
  const { activeShop } = useActiveShop();
  const [chosen, setChosen] = useState<NavKey>("home");

  const settingUp = activeShop?.status === "onboarding" && activeShop.permissions.includes("settings.write");
  const items = visibleNavItems({ permissions: activeShop?.permissions ?? [], settingUp, hasShop: activeShop !== null, platform: "mobile" });
  // A place that is not (or no longer) allowed falls back to home.
  const current: NavKey = items.some((i) => i.key === chosen) ? chosen : "home";

  let content;
  if (settingUp && current !== "account") content = <OnboardingGate />;
  else if (current === "settings") content = <SettingsPanel />;
  else if (current === "products") content = <ProductsPanel />;
  else if (current === "inventory") content = <InventoryPanel />;
  else if (current === "account") {
    content = (
      <>
        <AccountPanel />
        <MfaPanel />
        <LanguageSwitcher />
      </>
    );
  } else content = <ShopPanel />;

  return (
    <View className="flex-1 bg-white pt-10">
      <View className="flex-row items-center justify-between border-b border-slate-200 px-4 pb-3 pt-2">
        <Text className="flex-1 text-lg font-semibold text-slate-900" numberOfLines={1}>
          {activeShop?.name ?? PRODUCT_NAME}
        </Text>
        <Pressable accessibilityRole="button" onPress={() => void signOut().catch(() => undefined)} className="ps-3">
          <Text className="text-sm text-slate-600 underline">{t("auth.signOut")}</Text>
        </Pressable>
      </View>

      <ScrollView className="flex-1" contentContainerClassName="p-4">
        {content}
      </ScrollView>

      <View accessibilityRole="tablist" className="flex-row border-t border-slate-200">
        {items.map((item) => {
          const selected = item.key === current;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => setChosen(item.key)}
              className={`flex-1 items-center py-3 ${selected ? "bg-slate-900" : ""}`}
            >
              <Text className={`text-sm ${selected ? "text-white" : "text-slate-900"}`}>{t(item.labelKey)}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
