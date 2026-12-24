import { describe, expect, it } from "vitest";
import { AuthFailure } from "./failure.js";
import { createMfaOps } from "./mfa-ops.js";
import type { MfaApiLike, SupabaseResult } from "./mfa-ops.js";

const ok = (data: unknown): Promise<SupabaseResult> => Promise.resolve({ data, error: null });
const fail = (code: string): Promise<SupabaseResult> =>
  Promise.resolve({ data: null, error: { code } });

interface Calls {
  unenroll: string[];
  enroll: string[];
  verify: { factorId: string; code: string }[];
}

function fakeApi(
  overrides: Partial<MfaApiLike> = {},
  listed: unknown = { all: [], totp: [] },
): { api: MfaApiLike; calls: Calls } {
  const calls: Calls = { unenroll: [], enroll: [], verify: [] };
  const api: MfaApiLike = {
    listFactors: () => ok(listed),
    getAuthenticatorAssuranceLevel: () => ok({ currentLevel: "aal1", nextLevel: "aal1" }),
    enroll: (name) => {
      calls.enroll.push(name);
      return ok({ id: "new", totp: { secret: "S", uri: "otpauth://x" } });
    },
    challengeAndVerify: (factorId, code) => {
      calls.verify.push({ factorId, code });
      return ok({});
    },
    unenroll: (id) => {
      calls.unenroll.push(id);
      return ok({});
    },
    ...overrides,
  };
  return { api, calls };
}

describe("createMfaOps", () => {
  it("getMfaState combines factors and level", async () => {
    const { api } = fakeApi(
      { getAuthenticatorAssuranceLevel: () => ok({ currentLevel: "aal1", nextLevel: "aal2" }) },
      { totp: [{ id: "f1", friendly_name: "P", status: "verified" }], all: [] },
    );
    const state = await createMfaOps(api).getMfaState();
    expect(state.factors).toHaveLength(1);
    expect(state.nextLevel).toBe("aal2");
  });

  it("removes abandoned enrollments before starting a new one, with a unique name", async () => {
    const { api, calls } = fakeApi(
      {},
      { all: [{ id: "old", factor_type: "totp", status: "unverified" }], totp: [] },
    );
    const ops = createMfaOps(api, () => 36_000);
    const enrollment = await ops.startTotpEnrollment("Phone");
    expect(calls.unenroll).toEqual(["old"]);
    expect(calls.enroll).toEqual(["Phone 10"]);
    expect(enrollment.factorId).toBe("new");
  });

  it("sends only a clean 6-digit code, and refuses anything else without calling the server", async () => {
    const { api, calls } = fakeApi();
    const ops = createMfaOps(api);
    await ops.verifyTotpChallenge("f1", " 123 456 ");
    expect(calls.verify).toEqual([{ factorId: "f1", code: "123456" }]);
    await expect(ops.verifyTotpChallenge("f1", "12")).rejects.toMatchObject({
      code: "mfa_invalid_code",
    });
    await expect(ops.verifyTotpEnrollment("f1", "abcdef")).rejects.toMatchObject({
      code: "mfa_invalid_code",
    });
    expect(calls.verify).toHaveLength(1);
  });

  it("turns server errors into stable codes", async () => {
    const wrong = createMfaOps(
      fakeApi({ challengeAndVerify: () => fail("mfa_verification_failed") }).api,
    );
    await expect(wrong.verifyTotpChallenge("f", "123456")).rejects.toMatchObject({
      code: "mfa_invalid_code",
    });
    const limit = createMfaOps(
      fakeApi({ enroll: () => fail("too_many_enrolled_mfa_factors") }).api,
    );
    await expect(limit.startTotpEnrollment("P")).rejects.toMatchObject({
      code: "mfa_factor_limit",
    });
    const needAal2 = createMfaOps(fakeApi({ unenroll: () => fail("insufficient_aal") }).api);
    await expect(needAal2.removeFactor("f")).rejects.toMatchObject({ code: "mfa_required" });
  });

  it("maps a thrown network error and keeps failures as AuthFailure", async () => {
    const boom = createMfaOps(
      fakeApi({ listFactors: () => Promise.reject(new TypeError("Network request failed")) }).api,
    );
    const err = await boom.getMfaState().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AuthFailure);
    expect((err as AuthFailure).code).toBe("network_error");
  });

  it("stops enrollment when a leftover cannot be removed", async () => {
    const { api, calls } = fakeApi(
      { unenroll: () => fail("insufficient_aal") },
      { all: [{ id: "old", factor_type: "totp", status: "unverified" }] },
    );
    await expect(createMfaOps(api).startTotpEnrollment("P")).rejects.toMatchObject({
      code: "mfa_required",
    });
    expect(calls.enroll).toEqual([]);
  });
});
