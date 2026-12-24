import { describe, expect, it } from "vitest";
import { AuthFailure } from "./failure.js";
import {
  needsMfaChallenge,
  normalizeTotpCode,
  parseAuthLevel,
  parseMfaState,
  parseTotpEnrollment,
  staleUnverifiedFactorIds,
} from "./mfa.js";

describe("parseAuthLevel", () => {
  it("only an exact aal2 counts as aal2", () => {
    expect(parseAuthLevel("aal2")).toBe("aal2");
    for (const v of ["aal1", "AAL2", "", null, undefined, 2, {}])
      expect(parseAuthLevel(v)).toBe("aal1");
  });
});

describe("parseMfaState", () => {
  it("lists only verified TOTP factors", () => {
    const state = parseMfaState(
      {
        totp: [
          { id: "f1", friendly_name: "Phone", status: "verified" },
          { id: "f2", friendly_name: "Half done", status: "unverified" },
          { id: 5, status: "verified" },
        ],
      },
      { currentLevel: "aal1", nextLevel: "aal2" },
    );
    expect(state.factors).toEqual([{ id: "f1", friendlyName: "Phone" }]);
    expect(state.currentLevel).toBe("aal1");
    expect(state.nextLevel).toBe("aal2");
  });

  it("survives missing or strange answers (cautious defaults)", () => {
    expect(parseMfaState(null, undefined)).toEqual({
      factors: [],
      currentLevel: "aal1",
      nextLevel: "aal1",
    });
    expect(parseMfaState({ totp: "x" }, "y").factors).toEqual([]);
  });
});

describe("staleUnverifiedFactorIds", () => {
  it("returns unverified TOTP factors only", () => {
    const ids = staleUnverifiedFactorIds({
      all: [
        { id: "a", factor_type: "totp", status: "unverified" },
        { id: "b", factor_type: "totp", status: "verified" },
        { id: "c", factor_type: "phone", status: "unverified" },
      ],
    });
    expect(ids).toEqual(["a"]);
    expect(staleUnverifiedFactorIds(undefined)).toEqual([]);
  });
});

describe("parseTotpEnrollment", () => {
  it("reads id, secret, uri and qr", () => {
    const e = parseTotpEnrollment({
      id: "f9",
      totp: { secret: "ABC", uri: "otpauth://totp/x", qr_code: "data:image/svg+xml;utf-8,<svg/>" },
    });
    expect(e).toEqual({
      factorId: "f9",
      secret: "ABC",
      uri: "otpauth://totp/x",
      qrCode: "data:image/svg+xml;utf-8,<svg/>",
    });
  });
  it("accepts a missing qr and refuses incomplete answers", () => {
    expect(parseTotpEnrollment({ id: "f", totp: { secret: "S", uri: "u" } }).qrCode).toBeNull();
    expect(() => parseTotpEnrollment({ id: "f", totp: {} })).toThrow(AuthFailure);
    expect(() => parseTotpEnrollment(null)).toThrow(AuthFailure);
  });
});

describe("needsMfaChallenge", () => {
  it("is true only when a factor exists but this session has not used it", () => {
    const base = { factors: [] };
    expect(needsMfaChallenge({ ...base, currentLevel: "aal1", nextLevel: "aal2" })).toBe(true);
    expect(needsMfaChallenge({ ...base, currentLevel: "aal2", nextLevel: "aal2" })).toBe(false);
    expect(needsMfaChallenge({ ...base, currentLevel: "aal1", nextLevel: "aal1" })).toBe(false);
  });
});

describe("normalizeTotpCode", () => {
  it.each([
    ["123456", "123456"],
    [" 123 456 ", "123456"],
    ["123-456", "123456"],
  ])("accepts %j", (input, expected) => {
    expect(normalizeTotpCode(input)).toBe(expected);
  });
  it.each(["", "12345", "1234567", "12345a", "abcdef", "١٢٣٤٥٦"])("refuses %j", (input) => {
    expect(normalizeTotpCode(input)).toBeNull();
  });
});
