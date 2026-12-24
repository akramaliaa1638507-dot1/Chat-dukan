import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addCustomerAddress,
  createCustomer,
  deleteCustomerAddress,
  getCustomer,
  listCustomers,
  updateCustomer,
  updateCustomerAddress,
} from "../api/endpoints.js";
import type {
  CreateAddressRequest,
  CreateCustomerRequest,
  ListCustomersQuery,
  UpdateAddressRequest,
  UpdateCustomerRequest,
} from "../schemas/customers.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const root = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "customers"] as const;
/** Used by the live channel (phase 20) to ask for the customer lists again. */
export const customersRoot = root;
const inboxRoot = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "conversations"] as const;

export function useCustomers(shopId: string | null, query: Partial<ListCustomersQuery> = {}) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "list", query],
    queryFn: () => listCustomers(client, shopId as string, query),
    enabled: status === "signedIn" && shopId !== null,
  });
}

export function useCustomer(shopId: string | null, customerId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "one", customerId],
    queryFn: () => getCustomer(client, shopId as string, customerId as string),
    enabled: status === "signedIn" && shopId !== null && customerId !== null,
  });
}

/**
 * After any change the customers are reloaded, and so is the inbox (it shows the customer's name and number).
 * One helper for every mutation of this file.
 */
function useCustomerMutation<V, R>(
  shopId: string | null,
  run: (client: ReturnType<typeof useApiClient>, shopId: string, v: V) => Promise<R>,
) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (v: V) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return run(client, shopId, v);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) }),
        queryClient.invalidateQueries({ queryKey: inboxRoot(user?.id ?? null, shopId) }),
      ]);
    },
  });
}

export function useCreateCustomer(shopId: string | null) {
  return useCustomerMutation(shopId, (c, s, body: CreateCustomerRequest) =>
    createCustomer(c, s, body),
  );
}

export function useUpdateCustomer(shopId: string | null, customerId: string) {
  return useCustomerMutation(shopId, (c, s, body: UpdateCustomerRequest) =>
    updateCustomer(c, s, customerId, body),
  );
}

export function useAddAddress(shopId: string | null, customerId: string) {
  return useCustomerMutation(shopId, (c, s, body: CreateAddressRequest) =>
    addCustomerAddress(c, s, customerId, body),
  );
}

export function useUpdateAddress(shopId: string | null, customerId: string) {
  return useCustomerMutation(shopId, (c, s, v: { addressId: string; body: UpdateAddressRequest }) =>
    updateCustomerAddress(c, s, customerId, v.addressId, v.body),
  );
}

export function useDeleteAddress(shopId: string | null, customerId: string) {
  return useCustomerMutation(shopId, (c, s, addressId: string) =>
    deleteCustomerAddress(c, s, customerId, addressId),
  );
}
