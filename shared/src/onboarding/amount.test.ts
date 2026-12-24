import { describe, expect, it } from "vitest";
import { majorTextToMinor, minorToMajorText } from "./amount.js";

describe("majorTextToMinor", () => {
  it("converts whole and fractional amounts by the currency's minor unit", () => {
    expect(majorTextToMinor("5000", "PKR")).toBe(500000);
    expect(majorTextToMinor(" 5000.5 ", "PKR")).toBe(500050);
    expect(majorTextToMinor("12.34", "USD")).toBe(1234);
  });
  it("refuses anything that is not a plain positive amount", () => {
    for (const t of [
      "",
      "abc",
      "-5",
      "0",
      "0.00",
      "1,000",
      "1e3",
      "5.123",
      "٥٠٠٠",
      "12345678901234",
    ]) {
      expect(majorTextToMinor(t, "PKR"), t).toBeNull();
    }
    expect(majorTextToMinor("100", "XXX")).toBeNull();
  });
});

describe("minorToMajorText", () => {
  it("round trips what a person can type", () => {
    for (const [minor, code] of [
      [500000, "PKR"],
      [500050, "PKR"],
      [1234, "USD"],
      [5, "USD"],
    ] as const) {
      expect(majorTextToMinor(minorToMajorText(minor, code), code)).toBe(minor);
    }
    expect(minorToMajorText(500000, "PKR")).toBe("5000");
    expect(minorToMajorText(500050, "PKR")).toBe("5000.5");
    expect(minorToMajorText(5, "USD")).toBe("0.05");
  });
});
