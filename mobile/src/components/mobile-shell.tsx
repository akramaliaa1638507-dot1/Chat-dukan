import { visibleNavItems } from "@chatdukan/shared";
import type { NavKey } from "@chatdukan/shared";
import { useActiveShop, useAuth, useInboxRealtime, useNotifications } from "@chatdukan/shared/hooks";
import { PRODUCT_NAME } from "@chatdukan/shared";
import { useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { AccountDeletionPanel } from "./account-deletion-panel";
import { AccountPanel } from "./account-panel";
import { ConversationsPanel } from "./conversations-panel";
import { CustomersPanel } from "./customers-panel";
import { CustomerChatPanel } from "./customer-chat-panel";
import { AssistantSetupPanel } from "./assistant-setup-panel";
import { DeliveriesPanel } from "./deliveries-panel";
import { DeliveryProblemsPanel } from "./delivery-problems-panel";
import { RefundAdvicePanel } from "./refund-advice-panel";
import { RefundsPanel } from "./refunds-panel";
import { LanguageSwitcher } from "./language-switcher";
import { ThemeSwitcher } from "./theme-switcher";
import { LegalLinks } from "./legal-links";
import { OrdersToday } from "./orders-today";
import { InventoryPanel } from "./inventory-panel";
import { MfaPanel } from "./mfa-panel";
import { NotificationsPanel } from "./notifications-panel";
import { OnboardingGate } from "./onboarding-wizard";
import { ProductsPanel } from "./product-panel";
import { SettingsPanel } from "./settings-panel";
import { ShopPanel } from "./shop-panel";
import { AiLimitsPanel } from "./ai-limits-panel";
import { BillingPanel } from "./billing-panel";
import { SupportAccessPanel } from "./support-access-panel";
import { AssistantPanel } from "./assistant-panel";
import { MemoryPanel } from "./memory-panel";
import { ProposalsPanel } from "./proposals-panel";
import { InstructionsPanel } from "./instructions-panel";
import { TelegramPanel } from "./telegram-panel";
import { SmsPanel } from "./sms-panel";
import { MetaChatPanel } from "./meta-chat-panel";
import { ShopifyPanel } from "./shopify-panel";
import { WooCommercePanel } from "./woocommerce-panel";
import { GoogleSheetsPanel } from "./google-sheets-panel";
import { EmailAddressPanel } from "./email-address-panel";
import { WhatsAppPanel } from "./whatsapp-panel";

/**
 * The frame of the signed-in app (phase 12): a header with the shop name, the screen, and a bar of places at the bottom.
 * Places come from the same list as the web menu (shared navigation model). Layout uses start and end only, so the
 * `direction` style of DirectionView mirrors it for Urdu (untested on a device, brief item 16). The current place is plain
 * state, not a router: the back button leaves the app. A router can replace this later without touching the screens.
 * The inbox and the customers screen send the person to each other (phase 19C) through `link`: the place and the id to open.
 * Tapping a place in the bar clears it, so a later visit starts at the list.
 */
export function MobileShell() {
  const { t } = useTranslation();
  const { signOut } = useAuth();
  const { activeShop } = useActiveShop();
  // Live signals for the inbox and customers (phase 20), only for a ready shop and a person who may read conversations.
  useInboxRealtime(activeShop?.id ?? null, activeShop !== null && activeShop.status !== "onboarding" && activeShop.permissions.includes("conversations.read"));
  // The unread number in the bar (phase 23-2); asked again every 30 seconds.
  const unread = useNotifications(activeShop?.id ?? null, activeShop !== null && activeShop.status !== "onboarding" && activeShop.permissions.includes("conversations.read")).data?.unread_count ?? 0;
  const [chosen, setChosen] = useState<NavKey>("home");
  const [link, setLink] = useState<{ key: NavKey; id: string } | null>(null);
  const go = (key: NavKey, id: string) => {
    setLink({ key, id });
    setChosen(key);
  };

  const settingUp = activeShop?.status === "onboarding" && activeShop.permissions.includes("settings.write");
  const items = visibleNavItems({ permissions: activeShop?.permissions ?? [], settingUp, hasShop: activeShop !== null, platform: "mobile" });
  // A place that is not (or no longer) allowed falls back to home.
  const current: NavKey = items.some((i) => i.key === chosen) ? chosen : "home";

  let content;
  if (settingUp && current !== "account") content = <OnboardingGate />;
  else if (current === "settings") content = <SettingsPanel />;
  else if (current === "conversations") content = <ConversationsPanel initialId={link?.key === "conversations" ? link.id : null} onOpenCustomer={(id) => go("customers", id)} />;
  else if (current === "notifications") content = <NotificationsPanel onOpenConversation={(id) => go("conversations", id)} />;
  else if (current === "customers") content = <CustomersPanel initialId={link?.key === "customers" ? link.id : null} onOpenConversation={(id) => go("conversations", id)} />;
  else if (current === "deliveries") content = <DeliveriesPanel />;
  else if (current === "delivery_problems") content = <DeliveryProblemsPanel />;
  else if (current === "refund_advice") content = <RefundAdvicePanel />;
  else if (current === "refunds") content = <RefundsPanel />;
  else if (current === "products") content = <ProductsPanel />;
  else if (current === "inventory") content = <InventoryPanel />;
  else if (current === "whatsapp") content = <WhatsAppPanel />;
  else if (current === "telegram") content = <TelegramPanel />;
  else if (current === "shopify") content = <ShopifyPanel />;
  else if (current === "woocommerce") content = <WooCommercePanel />;
  else if (current === "google_sheets") content = <GoogleSheetsPanel />;
  else if (current === "email") content = <EmailAddressPanel />;
  else if (current === "sms") content = <SmsPanel />;
  else if (current === "meta_chat") content = <MetaChatPanel />;
  else if (current === "instructions") content = <InstructionsPanel />;
  else if (current === "assistant") content = <><CustomerChatPanel /><AssistantSetupPanel /><ProposalsPanel /><AssistantPanel /><MemoryPanel /></>;
  else if (current === "ai_limits") content = <AiLimitsPanel />;
  else if (current === "billing") content = <BillingPanel />;
  else if (current === "support_access") content = <SupportAccessPanel />;
  else if (current === "account") {
    content = (
      <>
        <AccountPanel />
        <MfaPanel />
        <LanguageSwitcher />
        <ThemeSwitcher />
        <LegalLinks />
        <AccountDeletionPanel />
      </>
    );
  } else content = <><OrdersToday /><ShopPanel /></>;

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

      <ScrollView className="flex-1" contentContainerClassName="p-4" keyboardShouldPersistTaps="handled">
        {content}
      </ScrollView>

      <View accessibilityRole="tablist" className="flex-row flex-wrap border-t border-slate-200">
        {items.map((item) => {
          const selected = item.key === current;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => {
                setLink(null);
                setChosen(item.key);
              }}
              className={`items-center py-3 ${items.length > 5 ? "min-w-[25%] flex-grow" : "flex-1"} ${selected ? "bg-slate-900" : ""}`}
            >
              <Text numberOfLines={1} className={`text-sm ${selected ? "text-white" : "text-slate-900"}`}>{item.key === "notifications" && unread > 0 ? `${t(item.labelKey)} (${unread > 99 ? "99+" : unread})` : t(item.labelKey)}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
