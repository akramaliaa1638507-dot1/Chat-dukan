import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { completeOnboarding, getOnboarding, saveOnboardingStep } from "../api/endpoints.js";
import type { OnboardingStep } from "../onboarding/spec.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const key = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "onboarding"] as const;

export function useOnboarding(shopId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: key(user?.id ?? null, shopId),
    queryFn: () => getOnboarding(client, shopId as string),
    enabled: status === "signedIn" && shopId !== null,
  });
}

export function useSaveOnboardingStep(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (input: { step: OnboardingStep; answer: unknown }) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return saveOnboardingStep(client, shopId, input.step, input.answer);
    },
    onSuccess: (state) => queryClient.setQueryData(key(user?.id ?? null, shopId), state),
  });
}

/** After finishing, the shop list is reloaded: the shop is no longer in onboarding and the app shows the normal screens. */
export function useCompleteOnboarding(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: () => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return completeOnboarding(client, shopId);
    },
    onSuccess: (state) => {
      queryClient.setQueryData(key(user?.id ?? null, shopId), state);
      return queryClient.invalidateQueries({ queryKey: ["me", user?.id ?? null, "shops"] });
    },
  });
}
