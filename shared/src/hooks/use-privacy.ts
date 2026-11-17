import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getPrivacySettings, listDataRequests, updatePrivacySettings } from "../api/endpoints.js";
import type { UpdatePrivacySettingsRequest } from "../schemas/privacy.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

/** The query key always names the user and the shop, so switching shop or account never shows another shop's data. */
const key = (userId: string | null, shopId: string | null, part: string) =>
  ["me", userId, "shops", shopId, "privacy", part] as const;

export function usePrivacySettings(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: key(user?.id ?? null, shopId, "settings"),
    queryFn: () => getPrivacySettings(client, shopId as string),
    enabled: status === "signedIn" && shopId !== null,
  });
}

export function useUpdatePrivacySettings(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (body: UpdatePrivacySettingsRequest) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return updatePrivacySettings(client, shopId, body);
    },
    onSuccess: (data) => queryClient.setQueryData(key(user?.id ?? null, shopId, "settings"), data),
  });
}

export function useDataRequests(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: key(user?.id ?? null, shopId, "requests"),
    queryFn: () => listDataRequests(client, shopId as string),
    enabled: status === "signedIn" && shopId !== null,
  });
}
