import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { askLogisticsAdvice, getLogisticsAdvice, getLogisticsAgent, listDeliveryExceptions, setLogisticsAgent } from "../api/logistics-endpoints.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

function useScope(shopId: string) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return { client, ready: status === "signedIn", key: ["me", user?.id ?? null, "shops", shopId, "logistics"] as const };
}

export function useDeliveryExceptions(shopId: string) {
  const s = useScope(shopId);
  return useQuery({ queryKey: [...s.key, "list"], queryFn: () => listDeliveryExceptions(s.client, shopId), enabled: s.ready });
}
export function useLogisticsAgent(shopId: string, allowed: boolean) {
  const s = useScope(shopId);
  return useQuery({ queryKey: [...s.key, "agent"], queryFn: () => getLogisticsAgent(s.client, shopId), enabled: s.ready && allowed });
}
/** With a `requestKey` (after asking) it looks again every 5 seconds until the run has ended. */
export function useLogisticsAdvice(shopId: string, id: string, requestKey: string | null) {
  const s = useScope(shopId);
  return useQuery({ queryKey: [...s.key, "advice", id, requestKey], queryFn: () => getLogisticsAdvice(s.client, shopId, id, requestKey), enabled: s.ready, placeholderData: (prev) => prev, refetchInterval: (query) => (requestKey && !query.state.data?.run_ended ? 5000 : false) });
}
export function useSetLogisticsAgent(shopId: string) {
  const s = useScope(shopId);
  const qc = useQueryClient();
  return useMutation({ mutationFn: (enabled: boolean) => setLogisticsAgent(s.client, shopId, enabled), onSuccess: () => qc.invalidateQueries({ queryKey: [...s.key, "agent"] }) });
}
export function useAskLogisticsAdvice(shopId: string, id: string) {
  const s = useScope(shopId);
  return useMutation({ mutationFn: (requestKey: string) => askLogisticsAdvice(s.client, shopId, id, requestKey) });
}
