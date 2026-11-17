import { AuthFailure, mapAuthError } from "./failure.js";
import {
  normalizeTotpCode,
  parseMfaState,
  parseTotpEnrollment,
  staleUnverifiedFactorIds,
} from "./mfa.js";
import type { MfaState, TotpEnrollment } from "./mfa.js";

/** What the Supabase answer looks like, without importing the SDK. The apps adapt the real SDK to this. */
export interface SupabaseResult {
  data: unknown;
  error: unknown;
}

export interface MfaApiLike {
  listFactors(): Promise<SupabaseResult>;
  getAuthenticatorAssuranceLevel(): Promise<SupabaseResult>;
  /** Starts a TOTP enrollment with this display name. */
  enroll(friendlyName: string): Promise<SupabaseResult>;
  challengeAndVerify(factorId: string, code: string): Promise<SupabaseResult>;
  unenroll(factorId: string): Promise<SupabaseResult>;
}

export interface MfaOps {
  getMfaState(): Promise<MfaState>;
  startTotpEnrollment(friendlyName: string): Promise<TotpEnrollment>;
  verifyTotpEnrollment(factorId: string, code: string): Promise<void>;
  verifyTotpChallenge(factorId: string, code: string): Promise<void>;
  removeFactor(factorId: string): Promise<void>;
}

function unwrap(result: SupabaseResult): unknown {
  if (result.error) throw mapAuthError(result.error);
  return result.data;
}

async function run<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw mapAuthError(e);
  }
}

/**
 * The second-factor logic shared by web and mobile. Supabase does the cryptography and the checking;
 * this code only prepares the calls, removes leftovers and turns errors into stable codes.
 * Time is injectable so the unique display name can be tested.
 */
export function createMfaOps(api: MfaApiLike, nowMs: () => number = Date.now): MfaOps {
  async function verify(factorId: string, rawCode: string): Promise<void> {
    const code = normalizeTotpCode(rawCode);
    if (code === null) throw new AuthFailure("mfa_invalid_code");
    await run(async () => {
      unwrap(await api.challengeAndVerify(factorId, code));
    });
  }

  return {
    getMfaState: () =>
      run(async () => {
        const factors = unwrap(await api.listFactors());
        const aal = unwrap(await api.getAuthenticatorAssuranceLevel());
        return parseMfaState(factors, aal);
      }),

    startTotpEnrollment: (friendlyName) =>
      run(async () => {
        // An abandoned earlier attempt would make Supabase refuse a new one, so remove those first.
        const listed = unwrap(await api.listFactors());
        for (const id of staleUnverifiedFactorIds(listed)) {
          const removed = await api.unenroll(id);
          if (removed.error) throw mapAuthError(removed.error);
        }
        // Display names must be unique per user; the time suffix keeps "add another device" working.
        const name = `${friendlyName} ${Math.floor(nowMs() / 1000).toString(36)}`;
        return parseTotpEnrollment(unwrap(await api.enroll(name)));
      }),

    verifyTotpEnrollment: verify,
    verifyTotpChallenge: verify,

    removeFactor: (factorId) =>
      run(async () => {
        unwrap(await api.unenroll(factorId));
      }),
  };
}
