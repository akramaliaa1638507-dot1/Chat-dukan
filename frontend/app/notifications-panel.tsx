"use client";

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
import Link from "next/link";

const plainButton = "self-start rounded border border-slate-300 px-3 py-1 disabled:opacity-50";

/**
 * Notifications (phase 23-2) for people with conversations.read: the list, "mark all as read", and the caller's own switches.
 * A notification holds a kind and a conversation id only, so the text here comes from our own strings, never from a customer.
 * Email and phone alerts are only saved for now (23-3 sends them): the screen says so. A new item is marked with the word, not with colour alone.
 */
export function NotificationsPanel() {
  const { activeShop } = useActiveShop();
  if (
    !activeShop ||
    activeShop.status === "onboarding" ||
    !activeShop.permissions.includes("conversations.read")
  )
    return null;
  return <Notifications shop={activeShop} />;
}

function Notifications({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const list = useNotifications(shop.id, true);
  const markRead = useMarkNotificationsRead(shop.id);
  const unread = list.data?.unread_count ?? 0;

  return (
    <div className="mt-4 flex flex-col gap-6">
      <section aria-labelledby="notifications-list" className="flex flex-col gap-3">
        <h2 id="notifications-list" className="sr-only">
          {t("notifications.title")}
        </h2>
        {list.isLoading && <p role="status">{t("notifications.loading")}</p>}
        {list.isError && (
          <p role="alert" className="text-red-700">
            {errorMessage(list.error)}
          </p>
        )}
        {list.data && (
          <>
            <div className="flex items-center justify-between gap-3">
              <p aria-live="polite" className="text-sm text-slate-600">
                {t("notifications.unreadCount", { n: unread })}
              </p>
              <button
                type="button"
                disabled={unread === 0 || markRead.isPending}
                onClick={() => markRead.mutate()}
                className={plainButton}
              >
                {t("notifications.markAllRead")}
              </button>
            </div>
            {markRead.isError && (
              <p role="alert" className="text-red-700">
                {errorMessage(markRead.error)}
              </p>
            )}
            {list.data.notifications.length === 0 ? (
              <p className="text-slate-600">{t("notifications.empty")}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-slate-200 rounded border border-slate-200">
                {list.data.notifications.map((n) => (
                  <li
                    key={n.id}
                    className={`flex flex-col gap-1 p-3 ${n.read ? "" : "bg-slate-50"}`}
                  >
                    <p className={n.read ? "" : "font-semibold"}>
                      {!n.read && (
                        <span className="me-2 rounded bg-slate-900 px-2 py-0.5 text-xs text-white">
                          {t("notifications.isNew")}
                        </span>
                      )}
                      {t(`notifications.kind.${n.kind}`)}
                    </p>
                    <p className="text-xs text-slate-600">
                      {new Date(n.created_at).toLocaleString()}
                    </p>
                    {n.conversation_id && (
                      <Link
                        href={`/dashboard/conversations#${n.conversation_id}`}
                        className="text-sm underline"
                      >
                        {t("notifications.open")}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      <Preferences shop={shop} />
    </div>
  );
}

function Preferences({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const prefs = useNotificationPreferences(shop.id, true);
  const update = useUpdateNotificationPreferences(shop.id);

  return (
    <section aria-labelledby="notifications-prefs" className="flex flex-col gap-2">
      <h2 id="notifications-prefs" className="text-lg font-semibold">
        {t("notifications.prefsTitle")}
      </h2>
      {prefs.isLoading && <p role="status">{t("notifications.prefsLoading")}</p>}
      {prefs.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(prefs.error)}
        </p>
      )}
      {prefs.data &&
        NOTIFICATION_CHANNELS.map((channel: NotificationChannel) => (
          <label key={channel} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={prefs.data[channel]}
              disabled={update.isPending}
              onChange={(e) => update.mutate({ [channel]: e.target.checked })}
            />
            {t(`notifications.channel.${channel}`)}
          </label>
        ))}
      {update.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(update.error)}
        </p>
      )}
      <p className="text-sm text-slate-600">{t("notifications.notYet")}</p>
    </section>
  );
}
