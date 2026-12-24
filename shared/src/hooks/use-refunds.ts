import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  approveRefund,
  completeRefund,
  failRefund,
  listRefunds,
  rejectRefund,
} from "../api/endpoints.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

// Phase 128: the refunds of the shop. `enabled` is false for a person without payments.read (the server would answer 403).
const root = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "refunds"] as const;
const adviceRoot = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "recommendations"] as const;

export function useRefunds(
  shopId: string | null,
  query: { status: string; limit?: number },
  enabled = true,
) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "list", query],
    queryFn: () => listRefunds(client, shopId as string, query),
    enabled: enabled && status === "signedIn" && shopId !== null,
  });
}

/** After any move the refund lists are loaded again, and so is the refund advice (a converted piece of advice shows its refund). */
function useRefundMove<V>(
  shopId: string | null,
  run: (client: ReturnType<typeof useApiClient>, shopId: string, v: V) => Promise<unknown>,
) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (v: V) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return run(client, shopId, v);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) });
      await queryClient.invalidateQueries({ queryKey: adviceRoot(user?.id ?? null, shopId) });
    },
  });
}

export function useApproveRefund(shopId: string | null) {
  return useRefundMove(shopId, (c, s, v: { id: string; expectedVersion: number }) =>
    approveRefund(c, s, v.id, { expected_version: v.expectedVersion }),
  );
}
export function useRejectRefund(shopId: string | null) {
  return useRefundMove(shopId, (c, s, v: { id: string; expectedVersion: number; reason: string }) =>
    rejectRefund(c, s, v.id, { expected_version: v.expectedVersion, reason: v.reason }),
  );
}
export function useCompleteRefund(shopId: string | null) {
  return useRefundMove(shopId, (c, s, v: { id: string; expectedVersion: number }) =>
    completeRefund(c, s, v.id, { expected_version: v.expectedVersion, money_returned: true }),
  );
}
export function useFailRefund(shopId: string | null) {
  return useRefundMove(shopId, (c, s, v: { id: string; expectedVersion: number; reason: string }) =>
    failRefund(c, s, v.id, { expected_version: v.expectedVersion, reason: v.reason }),
  );
}
