import { AuthFailure } from "./failure.js";

/** Authenticator assurance level: aal1 = password only, aal2 = password plus a second factor. */
export type AuthLevel = "aal1" | "aal2";

export interface MfaFactor {
  id: string;
  friendlyName: string | null;
}

export interface MfaState {
  /** Verified TOTP factors only. Half-finished enrollments are never listed. */
  factors: MfaFactor[];
  currentLevel: AuthLevel;
  nextLevel: AuthLevel;
}

export interface TotpEnrollment {
  factorId: string;
  /** Base32 key for manual entry. Secret: never log it, never store it. */
  secret: string;
  /** otpauth:// link. Phones can open it directly in an authenticator app. */
  uri: string;
  /** SVG image as a data URL, or null when the server did not send one. */
  qrCode: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Anything that is not exactly "aal2" counts as aal1 (the cautious reading). */
export function parseAuthLevel(value: unknown): AuthLevel {
  return value === "aal2" ? "aal2" : "aal1";
}

function factorList(data: unknown, key: string): Record<string, unknown>[] {
  if (!isRecord(data)) return [];
  const list = data[key];
  return Array.isArray(list) ? list.filter(isRecord) : [];
}

/** Builds the MFA state from the two Supabase answers (listFactors and getAuthenticatorAssuranceLevel). */
export function parseMfaState(factorsData: unknown, aalData: unknown): MfaState {
  const factors: MfaFactor[] = [];
  for (const f of factorList(factorsData, "totp")) {
    if (f["status"] !== "verified" || typeof f["id"] !== "string") continue;
    factors.push({
      id: f["id"],
      friendlyName: typeof f["friendly_name"] === "string" ? f["friendly_name"] : null,
    });
  }
  const a = isRecord(aalData) ? aalData : {};
  return {
    factors,
    currentLevel: parseAuthLevel(a["currentLevel"]),
    nextLevel: parseAuthLevel(a["nextLevel"]),
  };
}

/** Ids of TOTP factors that were started but never verified. They block a new enrollment with the same name. */
export function staleUnverifiedFactorIds(factorsData: unknown): string[] {
  const ids: string[] = [];
  for (const f of factorList(factorsData, "all")) {
    if (f["factor_type"] === "totp" && f["status"] === "unverified" && typeof f["id"] === "string")
      ids.push(f["id"]);
  }
  return ids;
}

export function parseTotpEnrollment(data: unknown): TotpEnrollment {
  const d = isRecord(data) ? data : {};
  const totp = isRecord(d["totp"]) ? d["totp"] : {};
  const id = d["id"];
  const secret = totp["secret"];
  const uri = totp["uri"];
  if (typeof id !== "string" || typeof secret !== "string" || typeof uri !== "string") {
    throw new AuthFailure("unknown_error");
  }
  const qr = totp["qr_code"];
  return { factorId: id, secret, uri, qrCode: typeof qr === "string" && qr.length > 0 ? qr : null };
}

/** True when the user has a second factor but this session has not used it yet. */
export function needsMfaChallenge(state: MfaState): boolean {
  return state.nextLevel === "aal2" && state.currentLevel !== "aal2";
}

/** Accepts "123 456" and "123-456". Returns the 6 digits, or null when the input cannot be a code. */
export function normalizeTotpCode(input: string): string | null {
  const digits = input.replace(/[\s-]/g, "");
  return /^[0-9]{6}$/.test(digits) ? digits : null;
}
