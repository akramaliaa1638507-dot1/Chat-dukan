import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "./config.js";

// app.json is static JSON and cannot import PRODUCT_NAME, so this test keeps them equal.
describe("product name", () => {
  it("mobile/app.json uses the single product name", () => {
    const raw = readFileSync(new URL("../../mobile/app.json", import.meta.url), "utf8");
    const app = JSON.parse(raw) as { expo: { name: string } };
    expect(app.expo.name).toBe(PRODUCT_NAME);
  });
});
