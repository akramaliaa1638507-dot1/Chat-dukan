import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getAssistantSetup, getCustomerChat, setAssistant, setAssistantTool, setCustomerChat } from "../api/endpoints.js";
import type { SetAssistantRequest } from "../ai-setup/api.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

// Phase 126: the shop's set-up of its merchant assistant. `enabled` is false for a person without ai.manage (the server would answer 403).
const root = (userId: string | null, shopId: string | null) => ["me", userId, "shops", shopId, "assistant-setup"] as const;

export function useAssistantSetup(shopId: string | null, enabled = true) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: root(user?.id ?? null, shopId),
    queryFn: () => getAssistantSetup(client, shopId as string),
    enabled: enabled && status === "signedIn" && shopId !== null,
  });
}

/** Every change answers with the whole set-up, which replaces the cached one, so the screen always shows what the server holds. */
function useSetupMutation<V>(shopId: string | null, run: (client: ReturnType<typeof useApiClient>, shopId: string, v: V) => ReturnType<typeof setAssistant>) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (v: V) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return run(client, shopId, v);
    },
    onSuccess: (data) => queryClient.setQueryData(root(user?.id ?? null, shopId), data),
  });
}

export function useSetAssistant(shopId: string | null) {
  return useSetupMutation(shopId, (c, s, body: SetAssistantRequest) => setAssistant(c, s, body));
}
export function useSetAssistantTool(shopId: string | null) {
  return useSetupMutation(shopId, (c, s, v: { toolKey: string; enabled: boolean; limits?: Readonly<Record<string, number>> }) => setAssistantTool(c, s, v.toolKey, v.enabled, v.limits));
}

/** Phase 264: AI replies to customers, on or off. */
export function useCustomerChat(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { status, user } = useAuth();
  const key = ["me", user?.id ?? null, "shops", shopId, "customer-chat"] as const;
  const query = useQuery({ queryKey: key, queryFn: () => getCustomerChat(client, shopId as string), enabled: status === "signedIn" && shopId !== null });
  const save = useMutation({
    mutationFn: (enabled: boolean) => (shopId === null ? Promise.reject(new Error("no active shop")) : setCustomerChat(client, shopId, { enabled })),
    onSuccess: (data) => queryClient.setQueryData(key, data),
  });
  return { query, save };
}
