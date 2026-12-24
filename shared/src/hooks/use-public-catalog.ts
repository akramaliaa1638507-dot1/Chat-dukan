import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getCatalogPage, getPublicCatalog, setCatalogPage } from "../api/endpoints.js";
import type { PublicCatalogQuery, SetCatalogPageRequest } from "../schemas/public-catalog.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

/**
 * The public page for a visitor. No sign-in is needed and nothing here depends on a person, so the key has no user id.
 * A 404 (not available) is final, so it is not retried.
 */
export function usePublicCatalog(slug: string | null, query: Partial<PublicCatalogQuery> = {}) {
  const client = useApiClient();
  return useQuery({
    queryKey: ["public", "catalog", slug, query],
    queryFn: () => getPublicCatalog(client, slug as string, query),
    enabled: slug !== null,
    retry: false,
    staleTime: 30_000,
    // While another page or category loads, keep showing the one on screen (the page language must not flicker).
    placeholderData: (previous) => previous,
  });
}

const stateKey = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "catalog-page"] as const;

export function useCatalogPage(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: stateKey(user?.id ?? null, shopId),
    queryFn: () => getCatalogPage(client, shopId as string),
    enabled: status === "signedIn" && shopId !== null,
  });
}

export function useSetCatalogPage(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (body: SetCatalogPageRequest) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return setCatalogPage(client, shopId, body);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: stateKey(user?.id ?? null, shopId) });
      // A page that was just turned off must not stay in this browser's cache.
      void queryClient.invalidateQueries({ queryKey: ["public", "catalog"] });
    },
  });
}
