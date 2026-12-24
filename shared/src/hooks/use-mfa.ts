import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "./auth-provider.js";

/** Factors of the signed-in user and the current assurance level. Read straight from the auth service. */
export function useMfaState() {
  const { status, user, getMfaState } = useAuth();
  return useQuery({
    queryKey: ["mfa-state", user?.id ?? null],
    queryFn: () => getMfaState(),
    enabled: status === "signedIn",
    retry: false,
  });
}

/**
 * Actions that change the second-factor setup. After each success every cached answer is refreshed,
 * because the session token changes when a code is verified (docs/02 section 23).
 */
export function useMfaActions() {
  const { startTotpEnrollment, verifyTotpEnrollment, verifyTotpChallenge, removeFactor } =
    useAuth();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries();

  const start = useMutation({
    mutationFn: (friendlyName: string) => startTotpEnrollment(friendlyName),
  });
  const verifyEnrollment = useMutation({
    mutationFn: (v: { factorId: string; code: string }) => verifyTotpEnrollment(v.factorId, v.code),
    onSuccess: refresh,
  });
  const challenge = useMutation({
    mutationFn: (v: { factorId: string; code: string }) => verifyTotpChallenge(v.factorId, v.code),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (factorId: string) => removeFactor(factorId),
    onSuccess: refresh,
  });
  return { start, verifyEnrollment, challenge, remove };
}
