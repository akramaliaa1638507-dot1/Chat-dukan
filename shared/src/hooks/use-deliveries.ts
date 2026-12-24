import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  assignDelivery,
  cancelDelivery,
  failDelivery,
  getDelivery,
  getDeliveryHistory,
  listDeliveries,
  openDelivery,
  recordDeliveryCash,
  stepDelivery,
} from "../api/endpoints.js";
import type {
  AssignDeliveryRequest,
  CancelDeliveryRequest,
  DeliveryResponse,
  FailDeliveryRequest,
  OpenDeliveryRequest,
  RecordCashRequest,
  RecordCashResponse,
  StepDeliveryRequest,
} from "../deliveries/api.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const root = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "deliveries"] as const;
/** Used by the live channel to ask for the deliveries again. */
export const deliveriesRoot = root;

/** `enabled` is false for a person who may not read deliveries (the server would answer 403). */
export function useDeliveries(
  shopId: string | null,
  query: { status?: string; limit?: number; orderId?: string } = {},
  enabled = true,
) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "list", query],
    queryFn: () => listDeliveries(client, shopId as string, query),
    enabled: enabled && status === "signedIn" && shopId !== null,
    // A rider's list is a working list: look again every 30 seconds while the screen is open.
    refetchInterval: 30_000,
  });
}

export function useDelivery(shopId: string | null, id: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "one", id],
    queryFn: () => getDelivery(client, shopId as string, id as string),
    enabled: status === "signedIn" && shopId !== null && id !== null,
  });
}

export function useDeliveryHistory(shopId: string | null, id: string | null, enabled: boolean) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "history", id],
    queryFn: () => getDeliveryHistory(client, shopId as string, id as string),
    enabled: enabled && status === "signedIn" && shopId !== null && id !== null,
  });
}

/** After any move the deliveries are loaded again, so the buttons always follow the server's state. */
function useDeliveryMutation<V, R>(
  shopId: string | null,
  run: (client: ReturnType<typeof useApiClient>, shopId: string, v: V) => Promise<R>,
) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (v: V) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return run(client, shopId, v);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) }),
  });
}

export type DeliveryStep = "pick-up" | "start-transit" | "deliver" | "return" | "settle";

export function useOpenDelivery(shopId: string | null) {
  return useDeliveryMutation(shopId, (c, s, body: OpenDeliveryRequest) => openDelivery(c, s, body));
}
export function useAssignDelivery(shopId: string | null) {
  return useDeliveryMutation(
    shopId,
    (c, s, v: { id: string; body: AssignDeliveryRequest }): Promise<DeliveryResponse> =>
      assignDelivery(c, s, v.id, v.body),
  );
}
export function useStepDelivery(shopId: string | null) {
  return useDeliveryMutation(
    shopId,
    (
      c,
      s,
      v: { id: string; step: DeliveryStep; body: StepDeliveryRequest },
    ): Promise<DeliveryResponse> => stepDelivery(c, s, v.id, v.step, v.body),
  );
}
export function useFailDelivery(shopId: string | null) {
  return useDeliveryMutation(
    shopId,
    (c, s, v: { id: string; body: FailDeliveryRequest }): Promise<DeliveryResponse> =>
      failDelivery(c, s, v.id, v.body),
  );
}
export function useCancelDelivery(shopId: string | null) {
  return useDeliveryMutation(
    shopId,
    (c, s, v: { id: string; body: CancelDeliveryRequest }): Promise<DeliveryResponse> =>
      cancelDelivery(c, s, v.id, v.body),
  );
}
export function useRecordDeliveryCash(shopId: string | null) {
  return useDeliveryMutation(
    shopId,
    (c, s, v: { id: string; body: RecordCashRequest }): Promise<RecordCashResponse> =>
      recordDeliveryCash(c, s, v.id, v.body),
  );
}
