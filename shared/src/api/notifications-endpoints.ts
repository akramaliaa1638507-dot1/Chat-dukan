import {
  markReadResultSchema,
  notificationAckSchema,
  notificationPreferencesSchema,
  notificationsSchema,
} from "../schemas/notifications.js";
import type {
  MarkReadResult,
  NotificationAck,
  NotificationPreferences,
  Notifications,
  PushTokenRequest,
  UpdateNotificationPreferencesRequest,
} from "../schemas/notifications.js";
import type { ApiClient } from "./client.js";

const base = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/notifications`;

/** The shop's notifications, newest first, with the caller's unread count. Needs conversations.read. */
export function listNotifications(client: ApiClient, shopId: string): Promise<Notifications> {
  return client.get(base(shopId), notificationsSchema);
}

/** Marks everything up to now as read, for the caller only. Needs conversations.read. */
export function markNotificationsRead(client: ApiClient, shopId: string): Promise<MarkReadResult> {
  return client.post(`${base(shopId)}/read`, {}, markReadResultSchema);
}

/** The caller's own switches (in app, email, push). */
export function getNotificationPreferences(
  client: ApiClient,
  shopId: string,
): Promise<NotificationPreferences> {
  return client.get(`${base(shopId)}/preferences`, notificationPreferencesSchema);
}

export function updateNotificationPreferences(
  client: ApiClient,
  shopId: string,
  body: UpdateNotificationPreferencesRequest,
): Promise<NotificationPreferences> {
  return client.put(`${base(shopId)}/preferences`, body, notificationPreferencesSchema);
}

/** Saves this phone's push token for the caller (phase 23-3). Safe to repeat. */
export function registerPushToken(
  client: ApiClient,
  shopId: string,
  body: PushTokenRequest,
): Promise<NotificationAck> {
  return client.put(`${base(shopId)}/push-token`, body, notificationAckSchema);
}

/** Removes this phone's token (at sign-out). */
export function removePushToken(
  client: ApiClient,
  shopId: string,
  body: PushTokenRequest,
): Promise<NotificationAck> {
  return client.post(`${base(shopId)}/push-token/remove`, body, notificationAckSchema);
}
