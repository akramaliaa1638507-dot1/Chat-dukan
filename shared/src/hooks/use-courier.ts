import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cancelCourierJob, dispatchCourier, getCourierPolicy, getCourierSettings, listCourierJobs, recordCourierCash, retryCourierJob, saveBookingAttempts, saveCourierSettings } from "../api/courier-endpoints.js";
import type { UpdateCourierSettingsRequest } from "../courier.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const root = (userId: string | null, shopId: string) => ["me", userId, "shops", shopId, "courier"] as const;

function useCourierQuery<T>(shopId: string, name: string, queryFn: () => Promise<T>, refetchInterval?: number) {
  const { status, user } = useAuth();
  return useQuery({ queryKey: [...root(user?.id ?? null, shopId), name], queryFn, enabled: status === "signedIn", ...(refetchInterval ? { refetchInterval } : {}) });
}

function useCourierMutation<V>(shopId: string, mutationFn: (v: V) => Promise<unknown>) {
  const { user } = useAuth();
  const cache = useQueryClient();
  return useMutation({ mutationFn, onSettled: () => cache.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) }) });
}

export type CourierCommand = { jobId: string } & ({ action: "retry" | "cancel" | "cancelChecked" } | { action: "cash"; collectedMinor: number });

/** The worker does each action after the answer, so the list is asked again every 10 seconds. */
export function useCourierJobs(shopId: string) {
  const client = useApiClient();
  return useCourierQuery(shopId, "jobs", () => listCourierJobs(client, shopId), 10_000);
}
export function useDispatchCourier(shopId: string) {
  const client = useApiClient();
  return useCourierMutation(shopId, (deliveryId: string) => dispatchCourier(client, shopId, deliveryId));
}
export function useCourierCommand(shopId: string) {
  const client = useApiClient();
  return useCourierMutation(shopId, (c: CourierCommand) => {
    if (c.action === "retry") return retryCourierJob(client, shopId, c.jobId);
    if (c.action === "cash") return recordCourierCash(client, shopId, c.jobId, c.collectedMinor);
    return cancelCourierJob(client, shopId, c.jobId, c.action === "cancelChecked");
  });
}
export function useCourierSettings(shopId: string) {
  const client = useApiClient();
  return useCourierQuery(shopId, "settings", () => getCourierSettings(client, shopId));
}
export function useSaveCourierSettings(shopId: string) {
  const client = useApiClient();
  return useCourierMutation(shopId, (v: { courierKey: string; body: UpdateCourierSettingsRequest }) => saveCourierSettings(client, shopId, v.courierKey, v.body));
}
export function useCourierPolicy(shopId: string) {
  const client = useApiClient();
  return useCourierQuery(shopId, "policy", () => getCourierPolicy(client, shopId));
}
export function useSaveBookingAttempts(shopId: string) {
  const client = useApiClient();
  return useCourierMutation(shopId, (attempts: number) => saveBookingAttempts(client, shopId, attempts));
}
