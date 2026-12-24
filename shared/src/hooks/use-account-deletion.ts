import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  cancelAccountDeletion,
  getAccountDeletion,
  listAccountDeletionShops,
  requestAccountDeletion,
} from "../api/account-deletion-endpoints.js";
import type { AccountDeletionRequest } from "../account-deletion.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const root = (userId: string | null) => ["me", userId, "account-deletion"] as const;

/** The waiting deletion request of this person, or `{ request: null }`. Asked once after sign-in; the screen of the waiting person follows it. */
export function useAccountDeletion(enabled = true) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null), "current"],
    queryFn: () => getAccountDeletion(client),
    enabled: enabled && status === "signedIn",
    retry: false,
  });
}

/** The shops this person owns alone and who could take them over. Only asked when the person opens the flow. */
export function useAccountDeletionShops(enabled: boolean) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null), "shops"],
    queryFn: () => listAccountDeletionShops(client),
    enabled: enabled && status === "signedIn",
    retry: false,
    staleTime: 0,
  });
}

/** Starts the deletion. The server needs a session that used the second factor and the word DELETE; it checks again. */
export function useRequestAccountDeletion() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (body: AccountDeletionRequest) => requestAccountDeletion(client, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: root(user?.id ?? null) }),
  });
}

/** "Keep my account". Needs only the sign-in. */
export function useCancelAccountDeletion() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: () => cancelAccountDeletion(client),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: root(user?.id ?? null) }),
  });
}
