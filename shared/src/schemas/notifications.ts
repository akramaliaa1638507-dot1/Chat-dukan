import { z } from "zod";

/**
 * Merchant notifications (phase 23-1): `GET /v1/shops/:shopId/notifications` and `POST .../notifications/read` (conversations.read),
 * `GET` and `PUT .../notifications/preferences` (shop.read: every member sets their own).
 * A notification holds ids and a kind only. The words of a customer are never copied into it.
 */
export const NOTIFICATION_KINDS = [
  "message_received",
  "message_failed",
  "template_status",
  "handover",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export const NOTIFICATION_CHANNELS = ["in_app", "email", "push"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/** What applies when a member never chose (the onboarding default: all on). In 23-1 only in_app has an effect. */
export const NOTIFICATION_DEFAULTS: Readonly<Record<NotificationChannel, boolean>> = {
  in_app: true,
  email: true,
  push: true,
};

export const NOTIFICATION_PAGE = { defaultLimit: 30, maxLimit: 100 } as const;

export const notificationSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(NOTIFICATION_KINDS),
  conversation_id: z.string().uuid().nullable(),
  created_at: z.string(),
  /** For the caller: false when it is newer than their own read mark. */
  read: z.boolean(),
});
export type Notification = z.infer<typeof notificationSchema>;

export const notificationsSchema = z.object({
  notifications: z.array(notificationSchema),
  /** For the caller. 0 when the caller turned in_app off. */
  unread_count: z.number().int().min(0),
});
export type Notifications = z.infer<typeof notificationsSchema>;

export const notificationsQuerySchema = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(NOTIFICATION_PAGE.maxLimit)
      .default(NOTIFICATION_PAGE.defaultLimit),
  })
  .strict();
export type NotificationsQuery = z.infer<typeof notificationsQuerySchema>;

export const notificationPreferencesSchema = z.object({
  in_app: z.boolean(),
  email: z.boolean(),
  push: z.boolean(),
});
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;

/** Strict: only the three switches, at least one. A member id or a shop id in the body is refused. */
export const updateNotificationPreferencesRequestSchema = z
  .object({
    in_app: z.boolean().optional(),
    email: z.boolean().optional(),
    push: z.boolean().optional(),
  })
  .strict()
  .refine((v) => v.in_app !== undefined || v.email !== undefined || v.push !== undefined, {
    message: "Send at least one switch",
  });
export type UpdateNotificationPreferencesRequest = z.infer<
  typeof updateNotificationPreferencesRequestSchema
>;

export const markReadResultSchema = z.object({ unread_count: z.literal(0) });
export type MarkReadResult = z.infer<typeof markReadResultSchema>;

/** A phone push token from Expo, for example `ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]`. Registered for the signed-in member only (phase 23-3). */
export const PUSH_TOKEN_PATTERN = /^(Exponent|Expo)PushToken\[[A-Za-z0-9_-]{10,200}\]$/;
export const pushTokenRequestSchema = z
  .object({ token: z.string().regex(PUSH_TOKEN_PATTERN) })
  .strict();
export type PushTokenRequest = z.infer<typeof pushTokenRequestSchema>;
export const notificationAckSchema = z.object({ ok: z.literal(true) });
export type NotificationAck = z.infer<typeof notificationAckSchema>;
