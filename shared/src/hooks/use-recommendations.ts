import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  convertRecommendation,
  dismissRecommendation,
  listRecommendations,
} from "../api/endpoints.js";
import type { ConvertRecommendationRequest } from "../ai-recommendations/api.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

// Phase 126: the refund advice of the merchant assistant. `enabled` is false for a person without payments.read (the server would answer 403).
const root = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "recommendations"] as const;

export function useRecommendations(
  shopId: string | null,
  query: { status?: string; limit?: number } = {},
  enabled = true,
) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "list", query],
    queryFn: () => listRecommendations(client, shopId as string, query),
    enabled: enabled && status === "signedIn" && shopId !== null,
  });
}

/** After any decision the list is loaded again, and so are the refunds' own lists once they have a screen (they share the shop root). */
export function useDismissRecommendation(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (v: { id: string; body: { expected_version: number; reason_code?: string } }) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return dismissRecommendation(client, shopId, v.id, v.body);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) }),
  });
}

export function useConvertRecommendation(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (v: { id: string; body: ConvertRecommendationRequest }) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return convertRecommendation(client, shopId, v.id, v.body);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) }),
  });
}
