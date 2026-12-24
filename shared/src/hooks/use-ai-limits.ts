import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getAiUsage,
  listAiBudgets,
  listAiSwitches,
  setAiBudget,
  setAiSwitch,
} from "../api/ai-limits-endpoints.js";
import type { SetBudgetRequest, SetKillSwitchRequest } from "../schemas/ai-limits.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const root = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "ai-limits"] as const;

/** What the AI cost this shop in the last `days` days (phase 33-3). Needs ai.manage. */
export function useAiUsage(shopId: string | null, days: number, enabled = true) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "usage", days],
    queryFn: () => getAiUsage(client, shopId as string, days),
    enabled: enabled && status === "signedIn" && shopId !== null,
  });
}

export function useAiBudgets(shopId: string | null, enabled = true) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "budgets"],
    queryFn: () => listAiBudgets(client, shopId as string),
    enabled: enabled && status === "signedIn" && shopId !== null,
  });
}

export function useAiSwitches(shopId: string | null, enabled = true) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "switches"],
    queryFn: () => listAiSwitches(client, shopId as string),
    enabled: enabled && status === "signedIn" && shopId !== null,
  });
}

/** Saves one budget. The server checks the numbers again and the permission; the lists ask again afterwards. */
export function useSetAiBudget(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (body: SetBudgetRequest) =>
      shopId === null
        ? Promise.reject(new Error("no active shop"))
        : setAiBudget(client, shopId, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) }),
  });
}

/** Pauses or resumes the AI of this shop (the whole AI or one assistant). */
export function useSetAiSwitch(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (body: SetKillSwitchRequest) =>
      shopId === null
        ? Promise.reject(new Error("no active shop"))
        : setAiSwitch(client, shopId, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) }),
  });
}
