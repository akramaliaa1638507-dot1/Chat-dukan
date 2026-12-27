import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { completeShopifyConnection, disconnectShopify, getShopifyConnection, getShopifyOrders, startShopifyConnection } from "../api/shopify-endpoints.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const stateKey = (userId: string | null, shopId: string | null) => ["me", userId, "shops", shopId, "shopify"] as const;

export function useShopifyConnection(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: stateKey(user?.id ?? null, shopId),
    queryFn: () => getShopifyConnection(client, shopId as string),
    enabled: status === "signedIn" && shopId !== null,
  });
}

export function useStartShopify() {
  const client = useApiClient();
  return useMutation({ mutationFn: (input: { shopId: string; query: string }) => startShopifyConnection(client, input.shopId, input.query) });
}

export function useCompleteShopify() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (input: { shopId: string; query: string }) => completeShopifyConnection(client, input.shopId, input.query),
    onSettled: (_data, _error, input) => queryClient.invalidateQueries({ queryKey: stateKey(user?.id ?? null, input.shopId) }),
  });
}

export function useDisconnectShopify(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: () => (shopId === null ? Promise.reject(new Error("no active shop")) : disconnectShopify(client, shopId)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: stateKey(user?.id ?? null, shopId) }),
  });
}

export function useShopifyOrders(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...stateKey(user?.id ?? null, shopId), "orders"] as const,
    queryFn: () => getShopifyOrders(client, shopId as string),
    enabled: status === "signedIn" && shopId !== null,
  });
}
