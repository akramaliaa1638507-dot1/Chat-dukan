import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  clearAdminFlag,
  getAdminRole,
  listAdminFlagChanges,
  listAdminFlags,
  setAdminFlag,
} from "../api/feature-flags-admin-endpoints.js";
import type { ClearFlagRequest, SetFlagRequest } from "../feature-flags/admin-api.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const root = (userId: string | null) => ["me", userId, "admin-flags"] as const;

/** The admin role of the signed-in person (null = not an active admin with a second factor). Phase 149. */
export function useAdminRole() {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null), "role"],
    queryFn: () => getAdminRole(client),
    enabled: status === "signedIn",
  });
}

export function useAdminFlags(enabled = true) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null), "list"],
    queryFn: () => listAdminFlags(client),
    enabled: enabled && status === "signedIn",
  });
}

export function useAdminFlagChanges(limit: number, enabled = true) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null), "changes", limit],
    queryFn: () => listAdminFlagChanges(client, limit),
    enabled: enabled && status === "signedIn",
  });
}

function useInvalidate() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return () => queryClient.invalidateQueries({ queryKey: root(user?.id ?? null) });
}

export function useSetAdminFlag() {
  const client = useApiClient();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: SetFlagRequest) => setAdminFlag(client, body),
    onSuccess: invalidate,
  });
}

export function useClearAdminFlag() {
  const client = useApiClient();
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: ClearFlagRequest) => clearAdminFlag(client, body),
    onSuccess: invalidate,
  });
}
