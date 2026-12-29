import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getAdminAiUsage, changeAdminAi, getAdminAiRuns, getAdminAiCompanyBudget, getAdminAiShop, getAdminAiSwitches, type AdminAiChange } from "../api/admin-ai-endpoints.js";
import type { AdminAiUsageDays } from "../admin-ai.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

export function useAdminAiSwitches() {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({ queryKey: ["me", user?.id ?? null, "admin", "ai", "switches"] as const, queryFn: () => getAdminAiSwitches(client), enabled: status === "signedIn", retry: false });
}
export function useAdminAiShop(shopId: string) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({ queryKey: ["me", user?.id ?? null, "admin", "ai", "shop", shopId] as const, queryFn: () => getAdminAiShop(client, shopId), enabled: status === "signedIn" && shopId !== "", retry: false });
}
export function useAdminAiCompanyBudget() {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({ queryKey: ["me", user?.id ?? null, "admin", "ai", "company-budget"] as const, queryFn: () => getAdminAiCompanyBudget(client), enabled: status === "signedIn", retry: false });
}

export function useAdminAiRuns(failedOnly: boolean) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({ queryKey: ["me", user?.id ?? null, "admin", "ai", "runs", failedOnly] as const, queryFn: () => getAdminAiRuns(client, failedOnly), enabled: status === "signedIn", retry: false });
}

export function useAdminAiUsage(days: AdminAiUsageDays) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({ queryKey: ["me", user?.id ?? null, "admin", "ai", "usage", days] as const, queryFn: () => getAdminAiUsage(client, days), enabled: status === "signedIn", retry: false });
}

export function useChangeAdminAi() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (change: AdminAiChange) => changeAdminAi(client, change),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["me", user?.id ?? null, "admin", "ai"] }),
  });
}
