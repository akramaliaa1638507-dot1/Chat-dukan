import { describe, expect, it } from "vitest";
import { diceMilli, foldForMatch, similarityMilli, tokens } from "./score.js";

describe("score", () => {
  it("folds case, punctuation, double letters, digits and invisible characters the same way on both sides", () => {
    expect(foldForMatch("  Cheeni!! ")).toBe("cheni");
    expect(foldForMatch("CHENI")).toBe("cheni");
    expect(foldForMatch("مجھے ٣ کلو")).toBe("مجھے 3 کلو");
    expect(foldForMatch("Galaxy\u200B A15")).toBe("galaxy a15");
  });
  it("cuts one trailing s of a long Latin word only", () => {
    expect(tokens("shirts")).toEqual(["shirt"]);
    expect(tokens("gas")).toEqual(["gas"]);
    expect(tokens("چینیs")).toEqual(["چینیs"]);
  });
  it("same text is 1000, plural and singular too, never above 999 otherwise", () => {
    expect(similarityMilli("cheni", "cheni")).toBe(1000);
    expect(similarityMilli(foldForMatch("shirts"), foldForMatch("shirt"))).toBe(1000);
    expect(similarityMilli("cotton shirt", "cotton shirt large")).toBeLessThan(1000);
  });
  it("an unrelated text scores low and an empty text scores zero", () => {
    expect(similarityMilli("laptop", "sugar")).toBeLessThan(300);
    expect(similarityMilli("", "sugar")).toBe(0);
    expect(diceMilli([], ["a"])).toBe(0);
  });
  it("Urdu script and Roman Urdu do not match each other without an alias", () => {
    expect(similarityMilli(foldForMatch("چینی"), foldForMatch("cheeni"))).toBe(0);
  });
});
