import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  connectTelegram,
  disconnectTelegram,
  getTelegramConnection,
} from "../api/telegram-endpoints.js";
import type { ConnectTelegramRequest } from "../telegram.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const stateKey = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "telegram"] as const;

export function useTelegramConnection(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: stateKey(user?.id ?? null, shopId),
    queryFn: () => getTelegramConnection(client, shopId as string),
    enabled: status === "signedIn" && shopId !== null,
  });
}

export function useConnectTelegram(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (body: ConnectTelegramRequest) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return connectTelegram(client, shopId, body);
    },
    // A failed connect can still change the account (it goes to `error`), so the state is read again either way.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: stateKey(user?.id ?? null, shopId) }),
  });
}

export function useDisconnectTelegram(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: () => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return disconnectTelegram(client, shopId);
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: stateKey(user?.id ?? null, shopId) }),
  });
}
