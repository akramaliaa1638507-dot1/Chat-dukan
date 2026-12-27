import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { completeGoogleSheetsConnection, disconnectGoogleSheets, getGoogleSheetsConnection, startGoogleSheetsConnection } from "../api/google-sheets-endpoints.js";
import type { GoogleSheetsCompleteRequest } from "../google-sheets.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const stateKey = (userId: string | null, shopId: string | null) => ["me", userId, "shops", shopId, "google-sheets"] as const;

export function useGoogleSheetsConnection(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: stateKey(user?.id ?? null, shopId),
    queryFn: () => getGoogleSheetsConnection(client, shopId as string),
    enabled: status === "signedIn" && shopId !== null,
  });
}

export function useStartGoogleSheets() {
  const client = useApiClient();
  return useMutation({ mutationFn: (shopId: string) => startGoogleSheetsConnection(client, shopId) });
}

export function useCompleteGoogleSheets() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (input: { shopId: string; body: GoogleSheetsCompleteRequest }) => completeGoogleSheetsConnection(client, input.shopId, input.body),
    onSettled: (_data, _error, input) => queryClient.invalidateQueries({ queryKey: stateKey(user?.id ?? null, input.shopId) }),
  });
}

export function useDisconnectGoogleSheets(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: () => (shopId === null ? Promise.reject(new Error("no active shop")) : disconnectGoogleSheets(client, shopId)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: stateKey(user?.id ?? null, shopId) }),
  });
}
