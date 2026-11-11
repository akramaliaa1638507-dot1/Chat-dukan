import { describe, expect, it } from "vitest";
import { UI_LANGUAGES } from "../registry/languages.js";
import { resources } from "./resources/index.js";

function keys(obj: unknown, prefix = ""): string[] {
  if (typeof obj !== "object" || obj === null) return [prefix];
  return Object.entries(obj).flatMap(([k, v]) => keys(v, prefix ? `${prefix}.${k}` : k));
}

describe("translations", () => {
  it("has a resource for every UI language in the registry, and no extra", () => {
    expect(Object.keys(resources).sort()).toEqual(UI_LANGUAGES.map((l) => l.code).sort());
  });

  it("every language has exactly the same keys as English", () => {
    const base = keys(resources.en.common).sort();
    for (const [lang, res] of Object.entries(resources)) {
      expect(keys(res.common).sort(), lang).toEqual(base);
    }
  });

  it("no empty strings", () => {
    for (const res of Object.values(resources)) {
      for (const k of keys(res.common)) expect(k.length).toBeGreaterThan(0);
    }
  });
});
