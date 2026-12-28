import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BillingClaimRequest } from "../billing.js";
import { getBillingManage, getBillingOffers, startBillingCheckout, getBillingState, getBillingManual, submitBillingClaim, getAdminClaims, decideAdminClaim } from "../api/billing-endpoints.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

export function useBillingState(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({ queryKey: ["me", user?.id ?? null, "shops", shopId, "billing"] as const, queryFn: () => getBillingState(client, shopId as string), enabled: status === "signedIn" && shopId !== null });
}

export function useBillingOffers(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({ queryKey: ["me", user?.id ?? null, "shops", shopId, "billing", "offers"] as const, queryFn: () => getBillingOffers(client, shopId as string), enabled: status === "signedIn" && shopId !== null });
}

export function useBillingCheckout() {
  const client = useApiClient();
  return useMutation({ mutationFn: (input: { shopId: string; planCode: string }) => startBillingCheckout(client, input.shopId, input.planCode) });
}

export function useBillingManage() {
  const client = useApiClient();
  return useMutation({ mutationFn: (shopId: string) => getBillingManage(client, shopId) });
}

const manualKey = (userId: string | null, shopId: string | null) => ["me", userId, "shops", shopId, "billing", "manual"] as const;

export function useBillingManual(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({ queryKey: manualKey(user?.id ?? null, shopId), queryFn: () => getBillingManual(client, shopId as string), enabled: status === "signedIn" && shopId !== null });
}

export function useSubmitBillingClaim() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (input: { shopId: string; body: BillingClaimRequest }) => submitBillingClaim(client, input.shopId, input.body),
    onSettled: (_data, _error, input) => queryClient.invalidateQueries({ queryKey: manualKey(user?.id ?? null, input.shopId) }),
  });
}

export function useAdminClaims() {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({ queryKey: ["me", user?.id ?? null, "admin", "claims"] as const, queryFn: () => getAdminClaims(client), enabled: status === "signedIn", retry: false });
}

export function useDecideAdminClaim() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (input: { claim_id: string; approve: boolean; note: string }) => decideAdminClaim(client, input),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["me", user?.id ?? null, "admin", "claims"] }),
  });
}
