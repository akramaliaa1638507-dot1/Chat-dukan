import { describe, expect, it } from "vitest";
import { REDACTED, isSensitiveKey, redactForAudit } from "./redact.js";

describe("isSensitiveKey", () => {
  it("catches common spellings", () => {
    for (const k of [
      "password",
      "Password",
      "access_token",
      "Access-Token",
      "refreshToken",
      "api_key",
      "apiKey",
      "client_secret",
      "Authorization",
      "cookie",
      "ciphertext",
      "wrapped_key",
      "otp",
      "totp_code",
      "phone",
      "customer_email",
      "message_text",
      "body",
      "code",
      "key",
      "pin",
    ]) {
      expect(isSensitiveKey(k), k).toBe(true);
    }
  });
  it("leaves ordinary field names alone", () => {
    for (const k of [
      "status",
      "role_key",
      "name",
      "amount_minor",
      "currency",
      "key_id",
      "key_version",
      "created",
      "provider_key",
    ]) {
      // key_id, key_version and provider_key are labels, not secrets: they normalize to names that do not match
      expect(isSensitiveKey(k), k).toBe(false);
    }
  });
});

describe("redactForAudit", () => {
  it("returns null for null and undefined", () => {
    expect(redactForAudit(null)).toBeNull();
    expect(redactForAudit(undefined)).toBeNull();
  });

  it("keeps normal fields and hides sensitive ones, at any depth", () => {
    const out = redactForAudit({
      status: "active",
      password: "hunter2",
      nested: { api_key: "abc", ok: 1, list: [{ token: "t", n: 2 }] },
    });
    expect(out).toEqual({
      status: "active",
      password: REDACTED,
      nested: { api_key: REDACTED, ok: 1, list: [{ token: REDACTED, n: 2 }] },
    });
  });

  it("hides token-looking values under harmless keys", () => {
    const jwt = "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJl";
    const hex = "a".repeat(40);
    const out = redactForAudit({ note: jwt, other: hex, fine: "short value" }) as Record<
      string,
      unknown
    >;
    expect(out["note"]).toBe(REDACTED);
    expect(out["other"]).toBe(REDACTED);
    expect(out["fine"]).toBe("short value");
  });

  it("cuts long strings, long arrays and many keys", () => {
    const long = "word ".repeat(100);
    const out = redactForAudit({
      text_note: long,
      arr: Array.from({ length: 100 }, (_, i) => i),
    }) as Record<string, unknown>;
    expect(String(out["text_note"]).length).toBeLessThan(260);
    expect((out["arr"] as unknown[]).length).toBe(41);
    const many = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`f${i}`, i]));
    const cutKeys = redactForAudit(many) as Record<string, unknown>;
    expect(Object.keys(cutKeys).length).toBe(41);
    expect(cutKeys["_cut_keys"]).toBe(40);
  });

  it("stops at a depth limit", () => {
    let deep: unknown = "end";
    for (let i = 0; i < 10; i += 1) deep = { a: deep };
    expect(JSON.stringify(redactForAudit(deep))).toContain("[too deep]");
  });

  it("never lets binary data through", () => {
    expect(redactForAudit({ blob: Buffer.from("secret bytes") })).toEqual({ blob: REDACTED });
  });

  it("replaces a result over the size cap with a marker", () => {
    const wide = Object.fromEntries(
      Array.from({ length: 40 }, (_, i) => [`k${i}`, "ab ".repeat(66).slice(0, 199)]),
    );
    const out = redactForAudit(wide) as Record<string, unknown>;
    expect(out["_cut"]).toBe(true);
    expect(typeof out["_bytes"]).toBe("number");
  });

  it("handles odd values without throwing", () => {
    const out = redactForAudit({
      n: NaN,
      i: Infinity,
      f: () => 1,
      u: undefined,
      d: new Date("2026-01-02T03:04:05Z"),
      b: 10n,
    }) as Record<string, unknown>;
    expect(out["n"]).toBeNull();
    expect(out["i"]).toBeNull();
    expect(out["f"]).toBeNull();
    expect(out["u"]).toBeNull();
    expect(out["d"]).toBe("2026-01-02T03:04:05.000Z");
    expect(out["b"]).toBe("10");
  });
});
