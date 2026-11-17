import { describe, expect, it } from "vitest";
import { decideAccess } from "./security.js";

const base = {
  aal: "aal1" as const,
  mfaEnrolled: false,
  emailVerified: true,
  requireVerifiedEmail: true,
};

describe("decideAccess (pure rule)", () => {
  it("opens for a normal user without a second factor", () => {
    expect(decideAccess(base)).toBe("ok");
  });

  it("closes a password-only session when the user HAS a second factor", () => {
    expect(decideAccess({ ...base, mfaEnrolled: true, aal: "aal1" })).toBe("mfa_required");
  });

  it("opens once the second factor was used in this session", () => {
    expect(decideAccess({ ...base, mfaEnrolled: true, aal: "aal2" })).toBe("ok");
  });

  it("an aal2 token never helps a user whose email is unconfirmed", () => {
    expect(decideAccess({ ...base, emailVerified: false, aal: "aal2" })).toBe("email_not_verified");
  });

  it("checks the email first, then the second factor", () => {
    expect(decideAccess({ ...base, emailVerified: false, mfaEnrolled: true })).toBe(
      "email_not_verified",
    );
  });

  it("ignores the email when the setting is off, but never the second factor", () => {
    expect(decideAccess({ ...base, emailVerified: false, requireVerifiedEmail: false })).toBe("ok");
    expect(
      decideAccess({
        ...base,
        emailVerified: false,
        requireVerifiedEmail: false,
        mfaEnrolled: true,
      }),
    ).toBe("mfa_required");
  });
});
