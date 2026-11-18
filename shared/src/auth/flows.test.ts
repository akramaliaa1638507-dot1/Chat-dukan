import { describe, expect, it } from "vitest";
import { secondsUntilResend } from "./cooldown.js";
import { mapAuthError } from "./failure.js";
import { resolveAccessGate } from "./gate.js";
import { checkNewPassword, utf8ByteLength } from "./password.js";

describe("secondsUntilResend", () => {
  it("allows the first send and counts down afterwards", () => {
    expect(secondsUntilResend(null, 1_000)).toBe(0);
    expect(secondsUntilResend(10_000, 10_000)).toBe(60);
    expect(secondsUntilResend(10_000, 40_000)).toBe(30);
    expect(secondsUntilResend(10_000, 70_000)).toBe(0);
    expect(secondsUntilResend(10_000, 99_000)).toBe(0);
  });
  it("a clock that went backwards never locks longer than the cooldown", () => {
    expect(secondsUntilResend(500_000, 1_000)).toBe(60);
  });
});

describe("checkNewPassword", () => {
  it("accepts 8 to 72 bytes when both fields match", () => {
    expect(checkNewPassword("12345678", "12345678")).toBeNull();
    expect(checkNewPassword("x".repeat(72), "x".repeat(72))).toBeNull();
  });
  it("flags short, too long (in bytes) and different passwords", () => {
    expect(checkNewPassword("1234567", "1234567")).toBe("rule");
    expect(checkNewPassword("x".repeat(73), "x".repeat(73))).toBe("rule");
    expect(checkNewPassword("12345678", "12345679")).toBe("mismatch");
  });
  it("counts Urdu letters as 2 bytes, so 37 of them are too long", () => {
    const urdu = "ا".repeat(37);
    expect(utf8ByteLength(urdu)).toBe(74);
    expect(checkNewPassword(urdu, urdu)).toBe("rule");
    expect(checkNewPassword("ا".repeat(36), "ا".repeat(36))).toBeNull();
  });
  it("counts emoji as 4 bytes", () => {
    expect(utf8ByteLength("😀")).toBe(4);
  });
});

describe("resolveAccessGate", () => {
  it("stays closed until the server answered, and when it failed", () => {
    expect(resolveAccessGate({ pending: true, failed: false, accessBlocked: undefined })).toBe(
      "loading",
    );
    expect(resolveAccessGate({ pending: false, failed: true, accessBlocked: undefined })).toBe(
      "error",
    );
    expect(resolveAccessGate({ pending: false, failed: false, accessBlocked: undefined })).toBe(
      "error",
    );
  });
  it("opens only on an explicit null", () => {
    expect(resolveAccessGate({ pending: false, failed: false, accessBlocked: null })).toBe("open");
    expect(
      resolveAccessGate({ pending: false, failed: false, accessBlocked: "mfa_required" }),
    ).toBe("mfa_required");
    expect(
      resolveAccessGate({ pending: false, failed: false, accessBlocked: "email_not_verified" }),
    ).toBe("email_not_verified");
  });
});

describe("mapAuthError, phase 5 codes", () => {
  it.each([
    [{ code: "mfa_verification_failed" }, "mfa_invalid_code"],
    [{ code: "mfa_verification_rejected" }, "mfa_invalid_code"],
    [{ code: "mfa_challenge_expired" }, "mfa_challenge_expired"],
    [{ code: "insufficient_aal" }, "mfa_required"],
    [{ code: "too_many_enrolled_mfa_factors" }, "mfa_factor_limit"],
    [{ code: "mfa_totp_enroll_not_enabled" }, "mfa_not_available"],
    [{ code: "mfa_totp_verify_not_enabled" }, "mfa_not_available"],
    [{ code: "same_password" }, "same_password"],
    [{ code: "reauthentication_needed" }, "reauth_required"],
    [{ code: "otp_expired" }, "link_expired"],
    [{ code: "session_not_found" }, "session_missing"],
    [{ name: "AuthSessionMissingError", message: "Auth session missing!" }, "session_missing"],
  ])("maps %j to %s", (input, expected) => {
    expect(mapAuthError(input).code).toBe(expected);
  });
  it("never keeps server text", () => {
    expect(mapAuthError({ code: "same_password", message: "secret detail" }).message).toBe(
      "same_password",
    );
  });
});
