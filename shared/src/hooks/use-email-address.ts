import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createEmailAddress, getEmailAddress } from "../api/email-endpoints.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const key = (userId: string | null, shopId: string | null) => ["me", userId, "shops", shopId, "email-address"] as const;

export function useEmailAddress(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({ queryKey: key(user?.id ?? null, shopId), queryFn: () => getEmailAddress(client, shopId as string), enabled: status === "signedIn" && shopId !== null });
}

export function useCreateEmailAddress() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (input: { shopId: string; localPart: string }) => createEmailAddress(client, input.shopId, input.localPart),
    onSettled: (_data, _error, input) => queryClient.invalidateQueries({ queryKey: key(user?.id ?? null, input.shopId) }),
  });
}
