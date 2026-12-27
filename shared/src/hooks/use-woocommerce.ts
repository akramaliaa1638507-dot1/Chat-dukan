import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { connectWooCommerce, disconnectWooCommerce, getWooCommerceConnection, getWooCommerceOrders } from "../api/woocommerce-endpoints.js";
import type { WooCommerceConnectRequest } from "../woocommerce.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const stateKey = (userId: string | null, shopId: string | null) => ["me", userId, "shops", shopId, "woocommerce"] as const;

export function useWooCommerceConnection(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: stateKey(user?.id ?? null, shopId),
    queryFn: () => getWooCommerceConnection(client, shopId as string),
    enabled: status === "signedIn" && shopId !== null,
  });
}

export function useConnectWooCommerce(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (input: WooCommerceConnectRequest) => (shopId === null ? Promise.reject(new Error("no active shop")) : connectWooCommerce(client, shopId, input)),
    // The keys are in the mutation variables: do not keep them in memory after the screen lets go.
    gcTime: 0,
    onSettled: () => queryClient.invalidateQueries({ queryKey: stateKey(user?.id ?? null, shopId) }),
  });
}

export function useDisconnectWooCommerce(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: () => (shopId === null ? Promise.reject(new Error("no active shop")) : disconnectWooCommerce(client, shopId)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: stateKey(user?.id ?? null, shopId) }),
  });
}

export function useWooCommerceOrders(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...stateKey(user?.id ?? null, shopId), "orders"] as const,
    queryFn: () => getWooCommerceOrders(client, shopId as string),
    enabled: status === "signedIn" && shopId !== null,
  });
}
