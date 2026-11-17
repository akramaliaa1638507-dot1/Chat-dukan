import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createShop, getMyShops } from "../api/endpoints.js";
import type { CreateShopRequest } from "../schemas/shop.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

/** The shops the signed-in user belongs to. Only runs while signed in. */
export function useMyShops() {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: ["me", user?.id ?? null, "shops"],
    queryFn: () => getMyShops(client),
    enabled: status === "signedIn",
  });
}

/** Creates a shop, then reloads the shop list so the new shop shows up. */
export function useCreateShop() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    // One key per submit attempt of a form instance: a double tap or a retry returns the same shop (brief item 23).
    mutationFn: (input: CreateShopRequest | { body: CreateShopRequest; idempotencyKey: string }) =>
      "body" in input
        ? createShop(client, input.body, input.idempotencyKey)
        : createShop(client, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["me", user?.id ?? null, "shops"] }),
  });
}
