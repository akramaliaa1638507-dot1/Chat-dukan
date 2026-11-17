import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addVariant,
  createProduct,
  getCategory,
  importProducts,
  getProduct,
  listCatalogUnits,
  listCategories,
  listProducts,
  updateProduct,
  updateVariant,
} from "../api/endpoints.js";
import type { ImportProductsRequest } from "../schemas/catalog-import.js";
import type {
  CreateProductRequest,
  CreateVariantRequest,
  ListCategoriesQuery,
  ListProductsQuery,
  UpdateProductRequest,
  UpdateVariantRequest,
} from "../schemas/catalog.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const root = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "products"] as const;

export function useProducts(shopId: string | null, query: Partial<ListProductsQuery> = {}) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "list", query],
    queryFn: () => listProducts(client, shopId as string, query),
    enabled: status === "signedIn" && shopId !== null,
  });
}

export function useProduct(shopId: string | null, productId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "one", productId],
    queryFn: () => getProduct(client, shopId as string, productId as string),
    enabled: status === "signedIn" && shopId !== null && productId !== null,
  });
}

/** After any change the list and the open product are reloaded (the list shows the price range and the variant count). */
function useCatalogMutation<V>(
  shopId: string | null,
  run: (client: ReturnType<typeof useApiClient>, shop: string, vars: V) => Promise<unknown>,
) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (vars: V) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return run(client, shopId, vars);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) }),
  });
}

export const useCreateProduct = (shopId: string | null) =>
  useCatalogMutation<CreateProductRequest>(shopId, (c, s, body) => createProduct(c, s, body));

export const useUpdateProduct = (shopId: string | null) =>
  useCatalogMutation<{ productId: string; body: UpdateProductRequest }>(shopId, (c, s, v) =>
    updateProduct(c, s, v.productId, v.body),
  );

export const useAddVariant = (shopId: string | null) =>
  useCatalogMutation<{ productId: string; body: CreateVariantRequest }>(shopId, (c, s, v) =>
    addVariant(c, s, v.productId, v.body),
  );

export const useUpdateVariant = (shopId: string | null) =>
  useCatalogMutation<{ productId: string; variantId: string; body: UpdateVariantRequest }>(
    shopId,
    (c, s, v) => updateVariant(c, s, v.productId, v.variantId, v.body),
  );

// Reference data changes rarely: kept for ten minutes, shared by every shop of the person.
const REFERENCE_STALE_MS = 10 * 60_000;

export function useCatalogUnits() {
  const client = useApiClient();
  const { status } = useAuth();
  return useQuery({
    queryKey: ["catalog", "units"],
    queryFn: () => listCatalogUnits(client),
    enabled: status === "signedIn",
    staleTime: REFERENCE_STALE_MS,
  });
}

export function useCategories(query: Partial<ListCategoriesQuery> = {}) {
  const client = useApiClient();
  const { status } = useAuth();
  return useQuery({
    queryKey: ["catalog", "categories", query],
    queryFn: () => listCategories(client, query),
    enabled: status === "signedIn",
    staleTime: REFERENCE_STALE_MS,
  });
}

export function useCategory(categoryKey: string | null) {
  const client = useApiClient();
  const { status } = useAuth();
  return useQuery({
    queryKey: ["catalog", "category", categoryKey],
    queryFn: () => getCategory(client, categoryKey as string),
    enabled: status === "signedIn" && categoryKey !== null,
    staleTime: REFERENCE_STALE_MS,
  });
}

/** One batch of an import. A check (dry_run) changes nothing, so it does not reload the product list. */
export function useImportBatch(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (body: ImportProductsRequest) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return importProducts(client, shopId, body);
    },
    onSuccess: (_result, body) =>
      body.dry_run
        ? undefined
        : queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) }),
  });
}
