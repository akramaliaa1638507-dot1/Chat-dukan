import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listCustomerConsents, recordCustomerConsent } from "../api/consent-endpoints.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

/** Phase 219: does this customer agree to order SMS? The newest answer counts, the same rule as migration 82. */
export function useSmsConsent(shopId: string | null, customerId: string) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { status, user } = useAuth();
  const queryKey = ["me", user?.id ?? null, "shops", shopId, "sms-consent", customerId] as const;
  const state = useQuery({
    queryKey,
    queryFn: async () => {
      const page = await listCustomerConsents(client, shopId as string, customerId);
      const last = page.entries.filter((e) => e.purpose === "messaging_opt_in" && (e.channel === "sms" || e.channel === null)).sort((a, b) => (BigInt(a.id) > BigInt(b.id) ? -1 : 1))[0];
      return last?.granted === true && last.channel === "sms";
    },
    enabled: status === "signedIn" && shopId !== null,
  });
  const save = useMutation({
    mutationFn: (granted: boolean) => recordCustomerConsent(client, shopId as string, { customer_id: customerId, purpose: "messaging_opt_in", channel: "sms", granted, text_version: "sms-2026-12" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });
  return { state, save };
}
