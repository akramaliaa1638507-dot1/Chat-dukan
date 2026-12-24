import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getNotificationPreferences,
  listNotifications,
  markNotificationsRead,
  registerPushToken,
  removePushToken,
  updateNotificationPreferences,
} from "../api/notifications-endpoints.js";
import type {
  PushTokenRequest,
  UpdateNotificationPreferencesRequest,
} from "../schemas/notifications.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

/** How often the list and the unread number ask again (the live signal of phase 20 is for conversations only). */
export const NOTIFICATIONS_REFRESH_MS = 30_000;

const root = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "notifications"] as const;

/** The notification list and the caller's unread count. `enabled` is false for a person without conversations.read or a shop in setup. */
export function useNotifications(shopId: string | null, enabled: boolean) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "list"],
    queryFn: () => listNotifications(client, shopId as string),
    enabled: enabled && status === "signedIn" && shopId !== null,
    refetchInterval: NOTIFICATIONS_REFRESH_MS,
  });
}

export function useMarkNotificationsRead(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: () => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return markNotificationsRead(client, shopId);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) });
    },
  });
}

export function useNotificationPreferences(shopId: string | null, enabled: boolean) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "preferences"],
    queryFn: () => getNotificationPreferences(client, shopId as string),
    enabled: enabled && status === "signedIn" && shopId !== null,
  });
}

/** The unread number depends on the in app switch, so the list asks again after a change. */
export function useUpdateNotificationPreferences(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (body: UpdateNotificationPreferencesRequest) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return updateNotificationPreferences(client, shopId, body);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) });
    },
  });
}

/** For the phone app (phase 23-3): save and remove this phone's push token. Nothing to refresh afterwards. */
export function usePushToken(shopId: string | null) {
  const client = useApiClient();
  const register = useMutation({
    mutationFn: (body: PushTokenRequest) =>
      shopId === null
        ? Promise.reject(new Error("no active shop"))
        : registerPushToken(client, shopId, body),
  });
  const remove = useMutation({
    mutationFn: (body: PushTokenRequest) =>
      shopId === null
        ? Promise.reject(new Error("no active shop"))
        : removePushToken(client, shopId, body),
  });
  return { register, remove };
}
