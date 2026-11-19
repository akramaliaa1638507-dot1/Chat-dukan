import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createWhatsAppTemplate, listWhatsAppTemplates, syncWhatsAppTemplates } from "../api/whatsapp-templates-endpoints.js";
import type { CreateWhatsAppTemplateRequest } from "../schemas/whatsapp-templates.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const listKey = (userId: string | null, shopId: string | null) => ["me", userId, "shops", shopId, "whatsapp-templates"] as const;

export function useWhatsAppTemplates(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: listKey(user?.id ?? null, shopId),
    queryFn: () => listWhatsAppTemplates(client, shopId as string),
    enabled: status === "signedIn" && shopId !== null,
  });
}

function useTemplateMutation<T>(shopId: string | null, call: (client: ReturnType<typeof useApiClient>, shopId: string, input: T) => Promise<unknown>) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (input: T) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return call(client, shopId, input);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: listKey(user?.id ?? null, shopId) });
    },
  });
}

export function useCreateWhatsAppTemplate(shopId: string | null) {
  return useTemplateMutation<CreateWhatsAppTemplateRequest>(shopId, (c, s, body) => createWhatsAppTemplate(c, s, body));
}

export function useSyncWhatsAppTemplates(shopId: string | null) {
  return useTemplateMutation<void>(shopId, (c, s) => syncWhatsAppTemplates(c, s));
}
