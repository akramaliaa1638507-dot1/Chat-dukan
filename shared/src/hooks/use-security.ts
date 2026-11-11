import { useQuery } from "@tanstack/react-query";
import { getSecurity } from "../api/endpoints.js";
import { resolveAccessGate } from "../auth/gate.js";
import type { AccessGate } from "../auth/gate.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

/** Asks the server whether this session may use the app yet. Only runs while signed in. */
export function useSecurity() {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: ["security", user?.id ?? null],
    queryFn: () => getSecurity(client),
    enabled: status === "signedIn",
    retry: false,
  });
}

/** The single decision the screens follow after sign-in. Closed until the server has answered. */
export function useAccessGate(): AccessGate {
  const security = useSecurity();
  return resolveAccessGate({
    pending: security.isPending,
    failed: security.isError,
    accessBlocked: security.data?.access_blocked,
  });
}
