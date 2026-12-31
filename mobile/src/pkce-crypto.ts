import * as Crypto from "expo-crypto";

// React Native has no Web Crypto, and without it Supabase would silently send a "plain" PKCE challenge.
// This gives it the two calls it needs (random bytes and SHA-256).
type CryptoShim = {
  getRandomValues?: unknown;
  subtle?: { digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer> };
};

const root = globalThis as unknown as { crypto?: CryptoShim };
const shim: CryptoShim = root.crypto ?? {};
shim.getRandomValues ??= Crypto.getRandomValues;
shim.subtle ??= {
  digest: (_algorithm, data) => Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, new Uint8Array(data)),
};
if (!root.crypto) root.crypto = shim;
