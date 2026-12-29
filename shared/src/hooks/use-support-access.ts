import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getSupportAccess, setSupportAccess, viewShopForSupport } from "../api/support-access-endpoints.js";
import type { AdminSupportViewRequest, SupportAccessRequest } from "../support-access.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const key = (userId: string | null, shopId: string | null) => ["me", userId, "shops", shopId, "support-access"] as const;

export function useSupportAccess(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({ queryKey: key(user?.id ?? null, shopId), queryFn: () => getSupportAccess(client, shopId as string), enabled: status === "signedIn" && shopId !== null });
}

export function useSetSupportAccess(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (body: SupportAccessRequest) => (shopId === null ? Promise.reject(new Error("no active shop")) : setSupportAccess(client, shopId, body)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(user?.id ?? null, shopId) }),
  });
}

/** A mutation on purpose: every look is logged, so nothing refetches it by itself. */
export function useViewShopForSupport() {
  const client = useApiClient();
  return useMutation({ mutationFn: (body: AdminSupportViewRequest) => viewShopForSupport(client, body) });
}
