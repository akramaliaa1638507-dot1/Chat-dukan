import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  activatePrompt,
  approvePrompt,
  createPrompt,
  getPrompt,
  listPrompts,
  retirePrompt,
  revisePrompt,
  submitPrompt,
  updatePrompt,
} from "../api/prompts-endpoints.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const root = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "ai-prompts"] as const;

/** The prompt versions of the active shop (the instruction box is one of them, see `instructionBoxState`). Needs ai.manage. */
export function usePrompts(shopId: string | null, enabled = true) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "list"],
    queryFn: () => listPrompts(client, shopId as string),
    enabled: enabled && status === "signedIn" && shopId !== null,
  });
}

/**
 * One version with its text and its evaluation runs. While the version is being checked (`evaluating` and the last run still `pending`)
 * the screen asks again every few seconds, so the result shows without a manual refresh.
 */
export function usePrompt(shopId: string | null, id: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "one", id],
    queryFn: () => getPrompt(client, shopId as string, id as string),
    enabled: status === "signedIn" && shopId !== null && id !== null,
    refetchInterval: (q) => {
      const d = q.state.data;
      return d !== undefined &&
        d.status === "evaluating" &&
        (d.eval_runs[0]?.outcome ?? "pending") === "pending"
        ? 4000
        : false;
    },
  });
}

export type PromptAction =
  | { kind: "create"; content: string }
  | { kind: "update"; id: string; content: string }
  | { kind: "submit"; id: string }
  | { kind: "revise"; id: string }
  | { kind: "approve"; id: string }
  | { kind: "activate"; id: string }
  | { kind: "retire"; id: string; reason: string };

/** Every move of the instruction box in one hook. The server decides the permission and the state rules; lists ask again afterwards. */
export function usePromptAction(
  shopId: string | null,
  box: { task: string; agentKind: "customer_chat" | "merchant_assistant"; outputSchemaKey: string },
) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (a: PromptAction) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      switch (a.kind) {
        case "create":
          return createPrompt(client, shopId, {
            task: box.task,
            agent_kind: box.agentKind,
            content: a.content,
            output_schema_key: box.outputSchemaKey,
          });
        case "update":
          return updatePrompt(client, shopId, a.id, { content: a.content });
        case "submit":
          return submitPrompt(client, shopId, a.id);
        case "revise":
          return revisePrompt(client, shopId, a.id);
        case "approve":
          return approvePrompt(client, shopId, a.id);
        case "activate":
          return activatePrompt(client, shopId, a.id);
        case "retire":
          return retirePrompt(client, shopId, a.id, { reason: a.reason });
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) }),
  });
}
