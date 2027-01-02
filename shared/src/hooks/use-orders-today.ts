import { useQuery } from "@tanstack/react-query";
import { getOrdersToday } from "../api/endpoints.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

/** Pass null for a person who may not read orders. */
export function useOrdersToday(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: ["me", user?.id ?? null, "shops", shopId, "orders-today"],
    queryFn: () => getOrdersToday(client, shopId as string),
    enabled: status === "signedIn" && shopId !== null,
  });
}
