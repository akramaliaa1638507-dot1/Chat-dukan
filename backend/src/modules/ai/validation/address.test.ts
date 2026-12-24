import { describe, expect, it } from "vitest";
import { addressRulesFor, checkAddress } from "./address.js";

const rules = addressRulesFor("PK");

describe("checkAddress", () => {
  it("a city and a street line make a complete address; the optional fields are not needed", () => {
    expect(checkAddress({ city: "Karachi", line1: "House 12, Street 4, Gulshan" }, rules)).toEqual({
      complete: true,
      missing: [],
      tooShort: [],
      tooLong: [],
    });
  });
  it("a missing or blank city or line is reported by name", () => {
    expect(checkAddress({}, rules).missing).toEqual(["city", "line1"]);
    expect(checkAddress({ city: "  ", line1: "House 12 Gulshan" }, rules).missing).toEqual([
      "city",
    ]);
    expect(checkAddress({ city: null, line1: null }, rules).complete).toBe(false);
  });
  it("a too short line is not an address", () => {
    const r = checkAddress({ city: "Lahore", line1: "ghar" }, rules);
    expect(r.tooShort).toEqual(["line1"]);
    expect(r.complete).toBe(false);
  });
  it("text over the stored length is reported and never cut", () => {
    const r = checkAddress(
      { city: "Karachi", line1: "x".repeat(201), postal_code: "1".repeat(21) },
      rules,
    );
    expect(r.tooLong).toEqual(["line1", "postal_code"]);
    expect(r.complete).toBe(false);
  });
  it("Urdu script counts by characters, and extra spaces do not help", () => {
    expect(checkAddress({ city: "کراچی", line1: "مکان نمبر ۱۲ گلشن" }, rules).complete).toBe(true);
    expect(checkAddress({ city: "Karachi", line1: "a    b" }, rules).tooShort).toEqual(["line1"]);
  });
  it("any country gets rules, lower case code too", () => {
    expect(addressRulesFor("pk")).toBe(addressRulesFor("AE"));
    expect(addressRulesFor("PK").required).toEqual(["city", "line1"]);
  });
});
