export type AuthErrorCode =
  | "invalid_credentials"
  | "email_not_confirmed"
  | "weak_password"
  | "user_exists"
  | "rate_limited"
  | "network_error"
  | "auth_not_configured"
  | "mfa_invalid_code"
  | "mfa_challenge_expired"
  | "mfa_required"
  | "mfa_factor_limit"
  | "mfa_not_available"
  | "same_password"
  | "reauth_required"
  | "link_expired"
  | "session_missing"
  | "oauth_cancelled"
  | "oauth_failed"
  | "unknown_error";

/** Sign-in problem with a stable code; the UI turns the code into text from translation files. */
export class AuthFailure extends Error {
  readonly code: AuthErrorCode;

  constructor(code: AuthErrorCode) {
    super(code);
    this.name = "AuthFailure";
    this.code = code;
  }
}

interface ErrorLike {
  code?: unknown;
  message?: unknown;
  status?: unknown;
  name?: unknown;
}

/** Maps a Supabase auth error (or anything) to a stable AuthFailure. Never keeps the original text. */
export function mapAuthError(error: unknown): AuthFailure {
  if (error instanceof AuthFailure) return error;
  const e: ErrorLike = typeof error === "object" && error !== null ? error : {};
  const code = typeof e.code === "string" ? e.code : "";
  switch (code) {
    case "invalid_credentials":
      return new AuthFailure("invalid_credentials");
    case "email_not_confirmed":
      return new AuthFailure("email_not_confirmed");
    case "weak_password":
      return new AuthFailure("weak_password");
    case "user_already_exists":
    case "email_exists":
      return new AuthFailure("user_exists");
    case "over_request_rate_limit":
    case "over_email_send_rate_limit":
      return new AuthFailure("rate_limited");
    case "mfa_verification_failed":
    case "mfa_verification_rejected":
      return new AuthFailure("mfa_invalid_code");
    case "mfa_challenge_expired":
      return new AuthFailure("mfa_challenge_expired");
    case "insufficient_aal":
      return new AuthFailure("mfa_required");
    case "too_many_enrolled_mfa_factors":
      return new AuthFailure("mfa_factor_limit");
    case "mfa_totp_enroll_not_enabled":
    case "mfa_totp_verify_not_enabled":
      return new AuthFailure("mfa_not_available");
    case "same_password":
      return new AuthFailure("same_password");
    case "reauthentication_needed":
    case "reauthentication_not_valid":
      return new AuthFailure("reauth_required");
    case "otp_expired":
      return new AuthFailure("link_expired");
    case "oauth_provider_not_supported":
    case "provider_disabled":
    case "flow_state_not_found":
    case "flow_state_expired":
    case "bad_code_verifier":
    case "bad_oauth_state":
    case "bad_oauth_callback":
      return new AuthFailure("oauth_failed");
    case "session_not_found":
      return new AuthFailure("session_missing");
  }
  if (e.status === 429) return new AuthFailure("rate_limited");
  const name = typeof e.name === "string" ? e.name : "";
  if (name === "AuthSessionMissingError") return new AuthFailure("session_missing");
  const message = typeof e.message === "string" ? e.message.toLowerCase() : "";
  if (name === "AuthRetryableFetchError" || message.includes("fetch") || message.includes("network")) {
    return new AuthFailure("network_error");
  }
  return new AuthFailure("unknown_error");
}
