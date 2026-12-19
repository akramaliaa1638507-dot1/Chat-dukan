import { useQuery } from "@tanstack/react-query";
import { listAiNotes } from "../api/endpoints.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

// Phase 136: the internal notes of the merchant assistant on one conversation. `enabled` is false for a person without conversations.read (the server would answer 403).
export function useAiNotes(shopId: string | null, conversationId: string | null, enabled = true) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: ["me", user?.id ?? null, "shops", shopId, "ai-notes", conversationId] as const,
    queryFn: () => listAiNotes(client, shopId as string, conversationId as string),
    enabled: enabled && status === "signedIn" && shopId !== null && conversationId !== null,
  });
}
