import { useQuery } from "@tanstack/react-query";
import { getHealth } from "../api/endpoints.js";
import { useApiClient } from "./api-client-context.js";

export const healthQueryKey = ["health"] as const;

export function useHealth() {
  const client = useApiClient();
  return useQuery({ queryKey: healthQueryKey, queryFn: () => getHealth(client) });
}
