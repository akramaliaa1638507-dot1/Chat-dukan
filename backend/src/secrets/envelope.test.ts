import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MAX_SECRET_BYTES, openSecret, rewrapSecret, sealSecret } from "./envelope.js";
import { SecretsError, parseKeyRing } from "./keyring.js";

const b64 = () => randomBytes(32).toString("base64");
const KEY1 = b64();
const KEY2 = b64();
const ring1 = parseKeyRing(`main:1:${KEY1}`, "main:1");
const ring12 = parseKeyRing(`main:1:${KEY1},main:2:${KEY2}`, "main:2");
const ring2only = parseKeyRing(`main:2:${KEY2}`, "main:2");
const CTX = "11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222";

describe("sealSecret and openSecret", () => {
  it("round trips, including non-ASCII text", () => {
    for (const secret of ["EAAG-token-123", "پاس ورڈ-توکن 🔑", "x"]) {
      expect(openSecret(ring1, sealSecret(ring1, secret, CTX), CTX)).toBe(secret);
    }
  });

  it("has the expected sizes and labels", () => {
    const s = sealSecret(ring1, "abcde", CTX);
    expect(s.nonce.length).toBe(12);
    expect(s.wrapNonce.length).toBe(12);
    expect(s.wrappedKey.length).toBe(32 + 16);
    expect(s.ciphertext.length).toBe(5 + 16);
    expect(s.keyId).toBe("main");
    expect(s.keyVersion).toBe(1);
  });

  it("never contains the plaintext", () => {
    const secret = "very-recognizable-plaintext-value";
    const s = sealSecret(ring1, secret, CTX);
    for (const part of [s.ciphertext, s.nonce, s.wrappedKey, s.wrapNonce]) {
      expect(part.toString("latin1")).not.toContain(secret);
    }
  });

  it("gives different output every time (fresh data key and nonces)", () => {
    const a = sealSecret(ring1, "same", CTX);
    const b = sealSecret(ring1, "same", CTX);
    expect(a.ciphertext.equals(b.ciphertext)).toBe(false);
    expect(a.nonce.equals(b.nonce)).toBe(false);
    expect(a.wrappedKey.equals(b.wrappedKey)).toBe(false);
    expect(a.wrapNonce.equals(b.wrapNonce)).toBe(false);
  });

  it("uses the active key for new secrets", () => {
    const s = sealSecret(ring12, "x", CTX);
    expect(s.keyVersion).toBe(2);
  });

  it("refuses an empty secret and one over the size limit", () => {
    expect(() => sealSecret(ring1, "", CTX)).toThrow(SecretsError);
    expect(() => sealSecret(ring1, "a".repeat(MAX_SECRET_BYTES + 1), CTX)).toThrow(SecretsError);
    expect(
      openSecret(ring1, sealSecret(ring1, "a".repeat(MAX_SECRET_BYTES), CTX), CTX),
    ).toHaveLength(MAX_SECRET_BYTES);
  });

  it("fails for another context (a row pasted onto another account)", () => {
    const s = sealSecret(ring1, "secret", CTX);
    const other = CTX.replace("2222", "3333");
    expect(() => openSecret(ring1, s, other)).toThrow(SecretsError);
  });

  const flip = (b: Buffer): Buffer => {
    const c = Buffer.from(b);
    c[0] = (c[0] ?? 0) ^ 1;
    return c;
  };

  it("fails when any stored part is changed", () => {
    const s = sealSecret(ring1, "secret", CTX);
    expect(() => openSecret(ring1, { ...s, ciphertext: flip(s.ciphertext) }, CTX)).toThrow(
      SecretsError,
    );
    expect(() => openSecret(ring1, { ...s, nonce: flip(s.nonce) }, CTX)).toThrow(SecretsError);
    expect(() => openSecret(ring1, { ...s, wrappedKey: flip(s.wrappedKey) }, CTX)).toThrow(
      SecretsError,
    );
    expect(() => openSecret(ring1, { ...s, wrapNonce: flip(s.wrapNonce) }, CTX)).toThrow(
      SecretsError,
    );
    expect(() => openSecret(ring1, { ...s, ciphertext: s.ciphertext.subarray(0, 3) }, CTX)).toThrow(
      SecretsError,
    );
  });

  it("fails when the key label is edited to another existing version", () => {
    const s = sealSecret(ring12, "secret", CTX); // wrapped with main:2
    expect(() => openSecret(ring12, { ...s, keyVersion: 1 }, CTX)).toThrow(SecretsError);
  });

  it("says unknown_key when the master key is not in the ring, and decrypt_failed otherwise", () => {
    const s = sealSecret(ring1, "secret", CTX);
    try {
      openSecret(ring2only, s, CTX);
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as SecretsError).code).toBe("unknown_key");
    }
    try {
      openSecret(ring1, { ...s, ciphertext: Buffer.alloc(40) }, CTX);
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as SecretsError).code).toBe("decrypt_failed");
      expect(String((err as Error).message)).not.toContain("secret");
    }
  });

  it("a different master key cannot open it", () => {
    const s = sealSecret(ring1, "secret", CTX);
    const wrongRing = parseKeyRing(`main:1:${b64()}`, "main:1");
    expect(() => openSecret(wrongRing, s, CTX)).toThrow(SecretsError);
  });
});

describe("rewrapSecret (master key rotation)", () => {
  it("moves the data key to the active master key and leaves the secret untouched", () => {
    const old = sealSecret(ring1, "rotate-me", CTX);
    const w = rewrapSecret(ring12, old, CTX);
    expect(w.keyVersion).toBe(2);
    expect(w.wrappedKey.equals(old.wrappedKey)).toBe(false);
    const moved = { ciphertext: old.ciphertext, nonce: old.nonce, ...w };
    // opens with a ring that has ONLY the new key: the old key is no longer needed
    expect(openSecret(ring2only, moved, CTX)).toBe("rotate-me");
  });

  it("needs the old key in the ring", () => {
    const old = sealSecret(ring1, "x", CTX);
    expect(() => rewrapSecret(ring2only, old, CTX)).toThrow(SecretsError);
  });

  it("fails for the wrong context", () => {
    const old = sealSecret(ring1, "x", CTX);
    expect(() => rewrapSecret(ring12, old, CTX.replace("2222", "3333"))).toThrow(SecretsError);
  });
});
