import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getAdminShopState, setAdminShopSuspended } from "../api/admin-shops-endpoints.js";
import type { AdminShopSuspendRequest } from "../admin-shops.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

export function useAdminShopState(shopId: string) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({ queryKey: ["me", user?.id ?? null, "admin", "shop-state", shopId] as const, queryFn: () => getAdminShopState(client, shopId), enabled: status === "signedIn", retry: false });
}

export function useSetAdminShopSuspended() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (body: AdminShopSuspendRequest) => setAdminShopSuspended(client, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["me", user?.id ?? null, "admin", "shop-state"] }),
  });
}
