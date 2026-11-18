import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { SecretsError } from "./keyring.js";
import type { KeyRing } from "./keyring.js";

/**
 * Envelope encryption (docs/03 section 5 item 1).
 *  - Every secret gets its own random 32-byte data key (DEK) and a fresh 12-byte nonce. AES-256-GCM.
 *  - The DEK is wrapped (encrypted) by a master key, also AES-256-GCM, with its own fresh nonce.
 *  - `context` (shop id and account id) is bound to both layers as authenticated data. A row copied to
 *    another account, or a key label edited in the database, makes decryption fail.
 *  - A data key encrypts exactly one message, and random 96-bit nonces are used for the wrap, which is
 *    safe far beyond the volume this product will reach (verify the limit before billions of secrets).
 *  - Authentication tags (16 bytes) are stored at the end of `ciphertext` and `wrappedKey`.
 * Pure functions: no database, no environment, no logging.
 */

export interface SealedSecret {
  ciphertext: Buffer;
  nonce: Buffer;
  wrappedKey: Buffer;
  wrapNonce: Buffer;
  keyId: string;
  keyVersion: number;
}

export interface Wrapping {
  wrappedKey: Buffer;
  wrapNonce: Buffer;
  keyId: string;
  keyVersion: number;
}

const TAG = 16;
export const MAX_SECRET_BYTES = 16_384;

function dataAad(context: string): Buffer {
  return Buffer.from(`ds1|${context}`, "utf8");
}

function wrapAad(keyId: string, keyVersion: number, context: string): Buffer {
  return Buffer.from(`wk1|${keyId}|${keyVersion}|${context}`, "utf8");
}

function encrypt(key: Buffer, nonce: Buffer, aad: Buffer, plain: Buffer): Buffer {
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(aad);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([body, cipher.getAuthTag()]);
}

function decrypt(key: Buffer, nonce: Buffer, aad: Buffer, sealed: Buffer): Buffer {
  if (sealed.length < TAG) throw new SecretsError("decrypt_failed", "decryption failed");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAAD(aad);
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG));
    return Buffer.concat([
      decipher.update(sealed.subarray(0, sealed.length - TAG)),
      decipher.final(),
    ]);
  } catch {
    // One message for every cause (wrong key, wrong context, tampering): nothing to learn from it.
    throw new SecretsError("decrypt_failed", "decryption failed");
  }
}

function wrapDataKey(ring: KeyRing, dek: Buffer, context: string): Wrapping {
  const master = ring.active;
  const wrapNonce = randomBytes(12);
  const wrappedKey = encrypt(
    master.key,
    wrapNonce,
    wrapAad(master.id, master.version, context),
    dek,
  );
  return { wrappedKey, wrapNonce, keyId: master.id, keyVersion: master.version };
}

function unwrapDataKey(ring: KeyRing, w: Wrapping, context: string): Buffer {
  const master = ring.find(w.keyId, w.keyVersion);
  if (!master)
    throw new SecretsError(
      "unknown_key",
      `master key ${w.keyId}:${w.keyVersion} is not in the key ring`,
    );
  return decrypt(master.key, w.wrapNonce, wrapAad(w.keyId, w.keyVersion, context), w.wrappedKey);
}

export function sealSecret(ring: KeyRing, plaintext: string, context: string): SealedSecret {
  const plain = Buffer.from(plaintext, "utf8");
  if (plain.length === 0 || plain.length > MAX_SECRET_BYTES) {
    throw new SecretsError("bad_input", `secret must be 1 to ${MAX_SECRET_BYTES} bytes`);
  }
  const dek = randomBytes(32);
  try {
    const nonce = randomBytes(12);
    const ciphertext = encrypt(dek, nonce, dataAad(context), plain);
    return { ciphertext, nonce, ...wrapDataKey(ring, dek, context) };
  } finally {
    dek.fill(0);
    plain.fill(0);
  }
}

export function openSecret(ring: KeyRing, sealed: SealedSecret, context: string): string {
  const dek = unwrapDataKey(ring, sealed, context);
  try {
    const plain = decrypt(dek, sealed.nonce, dataAad(context), sealed.ciphertext);
    try {
      return plain.toString("utf8");
    } finally {
      plain.fill(0);
    }
  } finally {
    dek.fill(0);
  }
}

/**
 * Master key rotation step for ONE credential: unwrap the data key with the old master key and wrap it
 * again with the active one. The secret itself is NOT decrypted and its ciphertext does not change.
 */
export function rewrapSecret(ring: KeyRing, sealed: SealedSecret, context: string): Wrapping {
  const dek = unwrapDataKey(ring, sealed, context);
  try {
    return wrapDataKey(ring, dek, context);
  } finally {
    dek.fill(0);
  }
}
