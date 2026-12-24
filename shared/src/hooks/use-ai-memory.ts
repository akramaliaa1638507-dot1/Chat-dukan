import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { addMemory, deleteMemory, listMemory, updateMemory } from "../api/ai-memory-endpoints.js";
import type { CreateMemoryRequest, UpdateMemoryRequest } from "../schemas/ai-memory.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const root = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "ai-memory"] as const;

/** The memory items of the active shop (phase 33B-3e). Needs ai.use. Expired items are in the list, marked. */
export function useMemoryItems(shopId: string | null, enabled = true) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: root(user?.id ?? null, shopId),
    queryFn: () => listMemory(client, shopId as string),
    enabled: enabled && status === "signedIn" && shopId !== null,
  });
}

export function useAddMemory(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (body: CreateMemoryRequest) =>
      shopId === null
        ? Promise.reject(new Error("no active shop"))
        : addMemory(client, shopId, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) }),
  });
}

export function useUpdateMemory(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (v: { itemId: string; body: UpdateMemoryRequest }) =>
      shopId === null
        ? Promise.reject(new Error("no active shop"))
        : updateMemory(client, shopId, v.itemId, v.body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) }),
  });
}

export function useDeleteMemory(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (itemId: string) =>
      shopId === null
        ? Promise.reject(new Error("no active shop"))
        : deleteMemory(client, shopId, itemId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) }),
  });
}
