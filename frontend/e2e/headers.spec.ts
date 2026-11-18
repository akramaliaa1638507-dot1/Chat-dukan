import { expect, test } from "@playwright/test";

// Phase 7 and phase 21 header rules, checked on the real running site (next.config.mjs).
test.describe("security headers", () => {
  test("a normal page cannot be put inside another site's frame", async ({ request }) => {
    const res = await request.get("/");
    expect(res.status()).toBe(200);
    expect(res.headers()["x-frame-options"]).toBe("DENY");
    expect(res.headers()["x-content-type-options"]).toBe("nosniff");
    expect(res.headers()["x-powered-by"]).toBeUndefined();
  });

  test("the chat window can be framed by any website, and only it", async ({ request }) => {
    const res = await request.get("/widget/some-shop");
    expect(res.status()).toBe(200);
    expect(res.headers()["x-frame-options"]).toBeUndefined();
    expect(res.headers()["content-security-policy"]).toContain("frame-ancestors *");
  });

  test("the widget script is served and cached for an hour", async ({ request }) => {
    const res = await request.get("/widget.js");
    expect(res.status()).toBe(200);
    expect(res.headers()["cache-control"]).toContain("max-age=3600");
  });
});
