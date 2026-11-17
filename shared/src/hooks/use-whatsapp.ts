import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { connectWhatsApp, getWhatsAppConnection } from "../api/whatsapp-endpoints.js";
import type { ConnectWhatsAppRequest } from "../schemas/whatsapp.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const stateKey = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "whatsapp"] as const;

export function useWhatsAppConnection(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: stateKey(user?.id ?? null, shopId),
    queryFn: () => getWhatsAppConnection(client, shopId as string),
    enabled: status === "signedIn" && shopId !== null,
  });
}

export function useConnectWhatsApp(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (body: ConnectWhatsAppRequest) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return connectWhatsApp(client, shopId, body);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: stateKey(user?.id ?? null, shopId) });
    },
  });
}
