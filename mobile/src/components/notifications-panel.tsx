import { NOTIFICATION_CHANNELS } from "@chatdukan/shared";
import type { NotificationChannel, ShopMembership } from "@chatdukan/shared";
import {
  useActiveShop,
  useMarkNotificationsRead,
  useNotificationPreferences,
  useNotifications,
  useUpdateNotificationPreferences,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { Text, View } from "react-native";
import { Btn, Check, ErrorText } from "./ui";

/**
 * Notifications on the phone (phase 23-2), same rules as the web screen. A notification holds a kind and a conversation id only, so
 * the text comes from our own strings. `onOpenConversation` is given by the shell (it opens the inbox on that conversation).
 * Email and phone alerts are only saved for now (23-3 sends them): the screen says so.
 */
export function NotificationsPanel({
  onOpenConversation,
}: {
  onOpenConversation?: (conversationId: string) => void;
}) {
  const { activeShop } = useActiveShop();
  if (
    !activeShop ||
    activeShop.status === "onboarding" ||
    !activeShop.permissions.includes("conversations.read")
  )
    return null;
  return <Notifications shop={activeShop} onOpenConversation={onOpenConversation} />;
}

function Notifications({
  shop,
  onOpenConversation,
}: {
  shop: ShopMembership;
  onOpenConversation: ((conversationId: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const list = useNotifications(shop.id, true);
  const markRead = useMarkNotificationsRead(shop.id);
  const prefs = useNotificationPreferences(shop.id, true);
  const update = useUpdateNotificationPreferences(shop.id);
  const unread = list.data?.unread_count ?? 0;

  return (
    <View className="gap-4">
      <Text className="text-lg font-semibold text-slate-900">{t("notifications.title")}</Text>

      {list.isLoading && <Text className="text-slate-600">{t("notifications.loading")}</Text>}
      {list.isError && <ErrorText>{errorMessage(list.error)}</ErrorText>}
      {list.data && (
        <View className="gap-3">
          <Text accessibilityLiveRegion="polite" className="text-sm text-slate-600">
            {t("notifications.unreadCount", { n: unread })}
          </Text>
          <Btn
            label={t("notifications.markAllRead")}
            busy={unread === 0 || markRead.isPending}
            onPress={() => markRead.mutate()}
          />
          {markRead.isError && <ErrorText>{errorMessage(markRead.error)}</ErrorText>}
          {list.data.notifications.length === 0 ? (
            <Text className="text-slate-600">{t("notifications.empty")}</Text>
          ) : (
            list.data.notifications.map((n) => (
              <View
                key={n.id}
                className={`gap-1 rounded border border-slate-200 p-3 ${n.read ? "" : "bg-slate-50"}`}
              >
                <Text className={`text-sm text-slate-900 ${n.read ? "" : "font-semibold"}`}>
                  {n.read ? "" : `${t("notifications.isNew")} · `}
                  {t(`notifications.kind.${n.kind}`)}
                </Text>
                <Text className="text-xs text-slate-600">
                  {new Date(n.created_at).toLocaleString()}
                </Text>
                {n.conversation_id && onOpenConversation ? (
                  <Btn
                    label={t("notifications.open")}
                    onPress={() => onOpenConversation(n.conversation_id as string)}
                  />
                ) : null}
              </View>
            ))
          )}
        </View>
      )}

      <View className="gap-2">
        <Text className="text-base font-semibold text-slate-900">
          {t("notifications.prefsTitle")}
        </Text>
        {prefs.isLoading && (
          <Text className="text-slate-600">{t("notifications.prefsLoading")}</Text>
        )}
        {prefs.isError && <ErrorText>{errorMessage(prefs.error)}</ErrorText>}
        {prefs.data &&
          NOTIFICATION_CHANNELS.map((channel: NotificationChannel) => (
            <Check
              key={channel}
              label={t(`notifications.channel.${channel}`)}
              checked={prefs.data[channel]}
              onChange={(v) => update.mutate({ [channel]: v })}
            />
          ))}
        {update.isError && <ErrorText>{errorMessage(update.error)}</ErrorText>}
        <Text className="text-sm text-slate-600">{t("notifications.notYet")}</Text>
      </View>
    </View>
  );
}
