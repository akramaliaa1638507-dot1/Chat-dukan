import { describe, expect, it } from "vitest";
import { makeSlug, slugify } from "./slug.js";

const DB_RULE = /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/;

describe("slug", () => {
  it("makes lower-case ASCII from a name", () => {
    expect(slugify("Ali's General Store!")).toBe("ali-s-general-store");
  });
  it("falls back to shop for names without ASCII letters", () => {
    expect(slugify("علی اسٹور")).toBe("shop");
    expect(slugify("--")).toBe("shop");
  });
  it("always fits the database rule, even for long or odd names", () => {
    const names = [
      "Ali Store",
      "x".repeat(200),
      "  -- Café Ünï -- ",
      "علی",
      "A B",
      "1",
      "a-".repeat(40),
    ];
    for (const name of names) {
      for (let i = 0; i < 20; i += 1) expect(makeSlug(name), name).toMatch(DB_RULE);
    }
  });
  it("adds a random suffix so equal names do not collide", () => {
    expect(makeSlug("Ali Store")).not.toBe(makeSlug("Ali Store"));
    expect(makeSlug("Ali Store", () => "abc123")).toBe("ali-store-abc123");
  });
});
