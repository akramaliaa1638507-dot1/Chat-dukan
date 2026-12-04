import { describe, expect, it } from "vitest";
import { detectScript, MAX_MESSAGE_CHARS, normalizeText } from "./normalize.js";

describe("normalizeText", () => {
  it("turns Arabic-Indic and Persian digits into plain digits", () => {
    expect(normalizeText("مجھے ٣ کلو اور ۲۰ پیس").text).toBe("مجھے 3 کلو اور 20 پیس");
  });
  it("unifies Arabic yeh and kaf with the Urdu letters", () => {
    expect(normalizeText("كتنے").text).toBe("کتنے");
    expect(normalizeText("ي").text).toBe("ی");
  });
  it("removes invisible controls, tatweel and marks", () => {
    expect(normalizeText("a\u200Bb\u202Ec\uFEFFd").text).toBe("abcd");
    expect(normalizeText("قیـــمت").text).toBe("قیمت");
  });
  it("maps Arabic punctuation and collapses spaces", () => {
    expect(normalizeText("کیا  ہے؟").text).toBe("کیا ہے?");
    expect(normalizeText("  a \n\t b  ").text).toBe("a b");
  });
  it("shrinks stretched letters but never digits", () => {
    expect(normalizeText("pleaseeee bhaaaai").text).toBe("pleasee bhaai");
    expect(normalizeText("1000").text).toBe("1000");
  });
  it("is stable: normalizing twice changes nothing more", () => {
    const once = normalizeText("كتنے ٣ pleaseee\u200B؟").text;
    expect(normalizeText(once).text).toBe(once);
    expect(normalizeText(once).changed).toBe(false);
  });
  it("cuts a very long message and says so", () => {
    const r = normalizeText("a ".repeat(5000));
    expect(r.truncated).toBe(true);
    expect(Array.from(r.text).length).toBeLessThanOrEqual(MAX_MESSAGE_CHARS);
  });
  it("detects the script", () => {
    expect(detectScript("mujhe cheeni chahiye")).toBe("latin");
    expect(detectScript("مجھے چینی چاہیے")).toBe("urdu_script");
    expect(detectScript("مجھے چینی shirt chahiye")).toBe("mixed");
    expect(detectScript("123 ...")).toBe("none");
  });
});
