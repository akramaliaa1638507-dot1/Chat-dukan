import { describe, expect, it } from "vitest";
import { checkCredentials } from "../schemas/auth.js";
import { AuthFailure, mapAuthError } from "./failure.js";

describe("mapAuthError", () => {
  it.each([
    [{ code: "invalid_credentials" }, "invalid_credentials"],
    [{ code: "email_not_confirmed" }, "email_not_confirmed"],
    [{ code: "weak_password" }, "weak_password"],
    [{ code: "user_already_exists" }, "user_exists"],
    [{ code: "email_exists" }, "user_exists"],
    [{ code: "over_request_rate_limit" }, "rate_limited"],
    [{ status: 429 }, "rate_limited"],
    [{ name: "AuthRetryableFetchError", message: "x" }, "network_error"],
    [{ message: "Network request failed" }, "network_error"],
    [{ code: "something_new" }, "unknown_error"],
    [null, "unknown_error"],
    ["text", "unknown_error"],
  ])("maps %j to %s", (input, expected) => {
    expect(mapAuthError(input).code).toBe(expected);
  });

  it("keeps an existing AuthFailure and never keeps server text", () => {
    const f = new AuthFailure("weak_password");
    expect(mapAuthError(f)).toBe(f);
    expect(mapAuthError({ code: "invalid_credentials", message: "secret detail" }).message).toBe(
      "invalid_credentials",
    );
  });
});

describe("checkCredentials", () => {
  it("accepts a normal email and password", () => {
    expect(checkCredentials({ email: " a@b.com ", password: "12345678" })).toBeNull();
  });
  it("flags a bad email", () => {
    expect(checkCredentials({ email: "nope", password: "12345678" })).toBe("email");
  });
  it("flags short and too long passwords", () => {
    expect(checkCredentials({ email: "a@b.com", password: "1234567" })).toBe("password");
    expect(checkCredentials({ email: "a@b.com", password: "x".repeat(73) })).toBe("password");
  });
});
