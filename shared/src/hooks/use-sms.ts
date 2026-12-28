import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getAdminSms, getSmsSettings, saveSmsSettings, setAdminSmsApproval } from "../api/sms-endpoints.js";
import type { AdminSmsApprovalRequest, SmsSettingsRequest } from "../sms.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const key = (userId: string | null, shopId: string | null) => ["me", userId, "shops", shopId, "sms"] as const;
const adminKey = (userId: string | null) => ["me", userId, "admin", "sms"] as const;

export function useSmsSettings(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({ queryKey: key(user?.id ?? null, shopId), queryFn: () => getSmsSettings(client, shopId as string), enabled: status === "signedIn" && shopId !== null });
}

export function useSaveSmsSettings() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (input: { shopId: string; body: SmsSettingsRequest }) => saveSmsSettings(client, input.shopId, input.body),
    onSettled: (_data, _error, input) => queryClient.invalidateQueries({ queryKey: key(user?.id ?? null, input.shopId) }),
  });
}

export function useAdminSms() {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({ queryKey: adminKey(user?.id ?? null), queryFn: () => getAdminSms(client), enabled: status === "signedIn", retry: false });
}

export function useSetAdminSmsApproval() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (input: AdminSmsApprovalRequest) => setAdminSmsApproval(client, input),
    onSettled: () => queryClient.invalidateQueries({ queryKey: adminKey(user?.id ?? null) }),
  });
}
