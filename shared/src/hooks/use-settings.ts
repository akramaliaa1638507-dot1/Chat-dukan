import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getSettings, updateSettings } from "../api/endpoints.js";
import type { UpdateSettingsRequest } from "../schemas/settings.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const key = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "settings"] as const;

export function useSettings(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: key(user?.id ?? null, shopId),
    queryFn: () => getSettings(client, shopId as string),
    enabled: status === "signedIn" && shopId !== null,
  });
}

/** After a change the shop list is reloaded too: the name and the time zone are shown there. */
export function useUpdateSettings(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (body: UpdateSettingsRequest) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return updateSettings(client, shopId, body);
    },
    onSuccess: (data) => {
      queryClient.setQueryData(key(user?.id ?? null, shopId), data);
      return queryClient.invalidateQueries({
        queryKey: ["me", user?.id ?? null, "shops"],
        exact: true,
      });
    },
  });
}
