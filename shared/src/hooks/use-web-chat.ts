import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getWebChat, setWebChat } from "../api/web-chat-endpoints.js";
import type { SetWebChatRequest } from "../schemas/web-chat.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const stateKey = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "web-chat"] as const;

export function useWebChat(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: stateKey(user?.id ?? null, shopId),
    queryFn: () => getWebChat(client, shopId as string),
    enabled: status === "signedIn" && shopId !== null,
  });
}

export function useSetWebChat(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (body: SetWebChatRequest) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return setWebChat(client, shopId, body);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: stateKey(user?.id ?? null, shopId) });
    },
  });
}
