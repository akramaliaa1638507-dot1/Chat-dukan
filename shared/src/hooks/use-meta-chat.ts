import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { connectMeta, disconnectMeta, getMetaConnection } from "../api/meta-chat-endpoints.js";
import type { ConnectMetaRequest, DisconnectMetaRequest } from "../meta-chat.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const key = (userId: string | null, shopId: string | null) => ["me", userId, "shops", shopId, "meta-chat"] as const;

export function useMetaConnection(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({ queryKey: key(user?.id ?? null, shopId), queryFn: () => getMetaConnection(client, shopId as string), enabled: status === "signedIn" && shopId !== null });
}

export function useConnectMeta() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (input: { shopId: string; body: ConnectMetaRequest }) => connectMeta(client, input.shopId, input.body),
    // The token must not stay in the mutation cache after the call.
    gcTime: 0,
    onSettled: (_data, _error, input) => queryClient.invalidateQueries({ queryKey: key(user?.id ?? null, input.shopId) }),
  });
}

export function useDisconnectMeta() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (input: { shopId: string; body: DisconnectMetaRequest }) => disconnectMeta(client, input.shopId, input.body),
    onSettled: (_data, _error, input) => queryClient.invalidateQueries({ queryKey: key(user?.id ?? null, input.shopId) }),
  });
}
