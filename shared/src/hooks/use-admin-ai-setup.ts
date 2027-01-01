import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  changeAdminPrompt, createAdminPrompt, getAdminAiSetup, getAdminPrompt, getAdminPrompts, saveAdminAiModel, saveAdminAiRoute, getAdminPlatformAgent, setAdminPlatformAgent, getAdminFxRates, setAdminFxRate,
  type AdminPromptChangeRequest, type AdminPromptCreateRequest,
} from "../api/admin-ai-setup-endpoints.js";
import type { AdminAiModelRequest, AdminAiRouteRequest, AdminPlatformAgentRequest, AdminFxRateRequest } from "../admin-ai-setup.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

function useSetupKey() {
  const { user } = useAuth();
  return ["me", user?.id ?? null, "admin", "ai-setup"] as const;
}

/** `enabled` lets the menu ask only for people who could be staff (phase 289). */
export function useAdminAiSetup(enabled = true) {
  const client = useApiClient();
  const { status } = useAuth();
  const key = useSetupKey();
  return useQuery({ queryKey: [...key, "models"], queryFn: () => getAdminAiSetup(client), enabled: enabled && status === "signedIn", retry: false });
}

export function useAdminPrompts() {
  const client = useApiClient();
  const { status } = useAuth();
  const key = useSetupKey();
  return useQuery({ queryKey: [...key, "prompts"], queryFn: () => getAdminPrompts(client), enabled: status === "signedIn", retry: false });
}

/** While a version is being evaluated by the worker, it is read again every 5 seconds. */
export function useAdminPrompt(id: string | null) {
  const client = useApiClient();
  const { status } = useAuth();
  const key = useSetupKey();
  return useQuery({
    queryKey: [...key, "prompt", id],
    queryFn: () => getAdminPrompt(client, id ?? ""),
    enabled: status === "signedIn" && id !== null,
    retry: false,
    refetchInterval: (query) => (query.state.data?.status === "evaluating" ? 5000 : false),
  });
}

function useSetupMutation<T, R>(mutationFn: (body: T) => Promise<R>) {
  const queryClient = useQueryClient();
  const key = useSetupKey();
  return useMutation({ mutationFn, onSettled: () => queryClient.invalidateQueries({ queryKey: key }) });
}

export function useSaveAdminAiModel() {
  const client = useApiClient();
  return useSetupMutation((body: AdminAiModelRequest) => saveAdminAiModel(client, body));
}
export function useSaveAdminAiRoute() {
  const client = useApiClient();
  return useSetupMutation((body: AdminAiRouteRequest) => saveAdminAiRoute(client, body));
}
export function useCreateAdminPrompt() {
  const client = useApiClient();
  return useSetupMutation((body: AdminPromptCreateRequest) => createAdminPrompt(client, body));
}
export function useChangeAdminPrompt() {
  const client = useApiClient();
  return useSetupMutation(({ id, ...body }: AdminPromptChangeRequest & { id: string }) => changeAdminPrompt(client, id, body));
}

export function useAdminPlatformAgent() {
  const client = useApiClient();
  const { status } = useAuth();
  const key = useSetupKey();
  return useQuery({ queryKey: [...key, "agent"], queryFn: () => getAdminPlatformAgent(client), enabled: status === "signedIn", retry: false });
}
export function useSetAdminPlatformAgent() {
  const client = useApiClient();
  return useSetupMutation((body: AdminPlatformAgentRequest) => setAdminPlatformAgent(client, body));
}

export function useAdminFxRates() {
  const client = useApiClient();
  const { status } = useAuth();
  const key = useSetupKey();
  return useQuery({ queryKey: [...key, "rates"], queryFn: () => getAdminFxRates(client), enabled: status === "signedIn", retry: false });
}
export function useSetAdminFxRate() {
  const client = useApiClient();
  return useSetupMutation((body: AdminFxRateRequest) => setAdminFxRate(client, body));
}
