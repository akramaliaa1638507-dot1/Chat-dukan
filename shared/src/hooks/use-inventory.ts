import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { adjustStock, listInventory, listMovements } from "../api/endpoints.js";
import type {
  AdjustStockRequest,
  ListInventoryQuery,
  ListMovementsQuery,
} from "../schemas/inventory.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const root = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "inventory"] as const;

export function useInventory(shopId: string | null, query: Partial<ListInventoryQuery> = {}) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "list", query],
    queryFn: () => listInventory(client, shopId as string, query),
    enabled: status === "signedIn" && shopId !== null,
  });
}

export function useMovements(
  shopId: string | null,
  variantId: string | null,
  query: Partial<ListMovementsQuery> = {},
) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "movements", variantId, query],
    queryFn: () => listMovements(client, shopId as string, variantId as string, query),
    enabled: status === "signedIn" && shopId !== null && variantId !== null,
  });
}

/** After a change the list and the ledger are reloaded. */
export function useAdjustStock(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (body: AdjustStockRequest) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return adjustStock(client, shopId, body);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) }),
  });
}
