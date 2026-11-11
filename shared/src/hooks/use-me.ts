import { useQuery } from "@tanstack/react-query";
import { getMe } from "../api/endpoints.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

/** Asks the server who it thinks we are. Only runs while signed in. */
export function useMe() {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: ["me", user?.id ?? null],
    queryFn: () => getMe(client),
    enabled: status === "signedIn",
  });
}
