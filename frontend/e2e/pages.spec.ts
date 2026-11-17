import { expect, test } from "@playwright/test";

// What a visitor sees in a real browser, without a backend (the server check on the home page is allowed to show an error).
test.describe("pages", () => {
  test("the home page shows a heading and the sign-in form", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("main h1")).toBeVisible();
    await expect(page.locator("input[type=password]").first()).toBeVisible();
  });

  test("the chat window opens without starting the sign-in code", async ({ page }) => {
    const authCalls: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes("/auth/v1/")) authCalls.push(req.url());
    });
    const res = await page.goto("/widget/some-shop");
    expect(res?.status()).toBe(200);
    await page.waitForLoadState("networkidle");
    expect(authCalls).toEqual([]);
  });
});
