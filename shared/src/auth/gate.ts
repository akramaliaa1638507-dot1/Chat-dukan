export type AccessGate = "loading" | "open" | "mfa_required" | "email_not_verified" | "error";

/**
 * What the app should show after sign-in. Decided from the server's answer (GET /v1/me/security),
 * never from anything the client computed. While the answer is missing or failed the app stays closed.
 */
export function resolveAccessGate(input: {
  pending: boolean;
  failed: boolean;
  accessBlocked: "mfa_required" | "email_not_verified" | null | undefined;
}): AccessGate {
  if (input.pending) return "loading";
  if (input.failed || input.accessBlocked === undefined) return "error";
  return input.accessBlocked === null ? "open" : input.accessBlocked;
}
