import { describe, expect, it } from "vitest";
import { isAutomatedMail, normalizeEmail, senderIdentity, senderIsAuthenticated, shopKeyFromRecipient } from "./rules.js";

const D = "mail.example.com";
const ok = { dkim: [{ domain: "gmail.com", pass: true }] };

describe("email rules", () => {
  it("reads one bare address only", () => {
    expect(normalizeEmail(" Ali@Gmail.com ")).toBe("ali@gmail.com");
    for (const bad of ["Ali <a@b.com>", "a@b.com,c@d.com", "a@localhost", "a@@b.com", ""]) expect(normalizeEmail(bad)).toBeNull();
  });
  it("finds the shop only on our domain", () => {
    expect(shopKeyFromRecipient("shop1@mail.example.com", D)).toBe("shop1");
    expect(shopKeyFromRecipient("shop1@mail.example.com.evil.com", D)).toBeNull();
  });
  it("stops loops and bulk mail", () => {
    expect(isAutomatedMail("a@gmail.com", {}, D)).toBe(false);
    expect(isAutomatedMail("a@gmail.com", { "auto-submitted": "auto-replied" }, D)).toBe(true);
    expect(isAutomatedMail("no-reply@gmail.com", {}, D)).toBe(true);
    expect(isAutomatedMail("shop1@mail.example.com", {}, D)).toBe(true);
  });
  it("needs DKIM for the From domain", () => {
    expect(senderIsAuthenticated("a@gmail.com", ok)).toBe(true);
    expect(senderIsAuthenticated("a@bank.com", ok)).toBe(false);
  });
  it("keeps unsigned mail out of the authenticated thread", () => {
    expect(senderIdentity("A@gmail.com", ok)).toBe("a@gmail.com");
    expect(senderIdentity("a@gmail.com", { dkim: [] })).toBe("unverified:a@gmail.com");
  });
});
