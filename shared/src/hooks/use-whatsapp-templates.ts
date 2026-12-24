import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createWhatsAppTemplate,
  listApprovedWhatsAppTemplates,
  listWhatsAppTemplates,
  sendWhatsAppTemplate,
  syncWhatsAppTemplates,
} from "../api/whatsapp-templates-endpoints.js";
import type {
  CreateWhatsAppTemplateRequest,
  SendWhatsAppTemplateRequest,
} from "../schemas/whatsapp-templates.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";
import { conversationsRoot } from "./use-conversations.js";

const listKey = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "whatsapp-templates"] as const;

export function useWhatsAppTemplates(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: listKey(user?.id ?? null, shopId),
    queryFn: () => listWhatsAppTemplates(client, shopId as string),
    enabled: status === "signedIn" && shopId !== null,
  });
}

function useTemplateMutation<T>(
  shopId: string | null,
  call: (client: ReturnType<typeof useApiClient>, shopId: string, input: T) => Promise<unknown>,
) {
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
  return useTemplateMutation<CreateWhatsAppTemplateRequest>(shopId, (c, s, body) =>
    createWhatsAppTemplate(c, s, body),
  );
}

export function useSyncWhatsAppTemplates(shopId: string | null) {
  return useTemplateMutation<void>(shopId, (c, s) => syncWhatsAppTemplates(c, s));
}

/** The approved templates for the inbox picker (phase 22E). Only asked for while the picker is on screen (`enabled`). */
export function useApprovedWhatsAppTemplates(shopId: string | null, enabled: boolean) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...listKey(user?.id ?? null, shopId), "approved"],
    queryFn: () => listApprovedWhatsAppTemplates(client, shopId as string),
    enabled: enabled && status === "signedIn" && shopId !== null,
  });
}

/** Sends an approved template to the customer of one conversation. The thread and the lists ask again afterwards. */
export function useSendWhatsAppTemplate(shopId: string | null, conversationId: string) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (body: SendWhatsAppTemplateRequest) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return sendWhatsAppTemplate(client, shopId, conversationId, body);
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: conversationsRoot(user?.id ?? null, shopId) }),
  });
}
