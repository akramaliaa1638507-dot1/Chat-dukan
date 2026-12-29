import { useQuery } from "@tanstack/react-query";
import { getAdminHealth } from "../api/admin-health-endpoints.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

/** Phase 254. Read again every minute while the screen is open. */
export function useAdminHealth() {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({ queryKey: ["me", user?.id ?? null, "admin", "health"] as const, queryFn: () => getAdminHealth(client), enabled: status === "signedIn", retry: false, refetchInterval: 60_000 });
}
