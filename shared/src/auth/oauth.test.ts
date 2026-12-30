import { describe, expect, it } from "vitest";
import { createPkceStorage, parseOAuthCallback } from "./oauth.js";

describe("parseOAuthCallback", () => {
  it("reads the PKCE code from a web and a deep link", () => {
    expect(parseOAuthCallback("https://app.example/auth/callback?code=abc")).toEqual({ code: "abc" });
    expect(parseOAuthCallback("chatdukan://auth/callback?code=a%2Fb")).toEqual({ code: "a/b" });
  });
  it("treats a refusal as cancelled and any other error as failed", () => {
    expect(parseOAuthCallback("x://c?error=access_denied")).toEqual({ error: "oauth_cancelled" });
    expect(parseOAuthCallback("x://c#error=server_error")).toEqual({ error: "oauth_failed" });
  });
  it("never accepts tokens from a link", () => {
    expect(parseOAuthCallback("x://c#access_token=t&refresh_token=r")).toEqual({ error: "oauth_failed" });
  });
});

describe("createPkceStorage", () => {
  it("persists only the code verifier", async () => {
    const saved = new Map<string, string>();
    const storage = createPkceStorage(() => ({
      getItem: (k) => saved.get(k) ?? null,
      setItem: (k, v) => void saved.set(k, v),
      removeItem: (k) => void saved.delete(k),
    }));
    await storage.setItem("cd-oauth-code-verifier", "v");
    await storage.setItem("cd-oauth", "session");
    expect([...saved.keys()]).toEqual(["cd-oauth-code-verifier"]);
    expect(storage.getItem("cd-oauth")).toBe("session");
    storage.clearSession();
    expect(storage.getItem("cd-oauth")).toBeNull();
  });
});
