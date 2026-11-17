/**
 * Master keys (docs/03 section 5). A key ring is a small list of 32-byte keys, each named by an id and
 * a version, plus the one that is ACTIVE for new encryption. Old versions stay in the ring until every
 * credential has been re-wrapped (see rotation in credentials.ts), then they are removed from the
 * environment.
 *
 * Environment format (both values are secrets, never commit them):
 *   SECRETS_KEYS="main:1:<base64 of 32 random bytes>,main:2:<base64 of 32 random bytes>"
 *   SECRETS_ACTIVE_KEY="main:2"
 * Make a key:  node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
 */

export class SecretsError extends Error {
  readonly code: "bad_key_ring" | "unknown_key" | "decrypt_failed" | "bad_input";
  constructor(code: SecretsError["code"], message: string) {
    super(message);
    this.name = "SecretsError";
    this.code = code;
  }
}

export interface MasterKey {
  id: string;
  version: number;
  /** 32 raw bytes. Never log, never serialize. */
  key: Buffer;
}

export interface KeyRing {
  readonly active: MasterKey;
  find(id: string, version: number): MasterKey | undefined;
  /** Labels only (no key bytes), safe for logs and the startup message. */
  describe(): { id: string; version: number; active: boolean }[];
}

const KEY_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Error messages never contain key material, not even a part of it. */
export function parseKeyRing(keysText: string, activeText: string): KeyRing {
  const keys = new Map<string, MasterKey>();
  const entries = keysText
    .split(",")
    .map((x) => x.trim())
    .filter((x) => x.length > 0);
  if (entries.length === 0) throw new SecretsError("bad_key_ring", "SECRETS_KEYS has no keys");

  entries.forEach((entry, i) => {
    const parts = entry.split(":");
    if (parts.length !== 3)
      throw new SecretsError(
        "bad_key_ring",
        `SECRETS_KEYS entry ${i + 1} must be id:version:base64`,
      );
    const [id, versionText, b64] = parts as [string, string, string];
    if (!KEY_ID.test(id))
      throw new SecretsError("bad_key_ring", `SECRETS_KEYS entry ${i + 1}: bad key id`);
    if (!/^[1-9][0-9]{0,8}$/.test(versionText)) {
      throw new SecretsError(
        "bad_key_ring",
        `SECRETS_KEYS entry ${i + 1}: version must be a positive whole number`,
      );
    }
    if (!BASE64.test(b64))
      throw new SecretsError("bad_key_ring", `SECRETS_KEYS entry ${i + 1}: key is not base64`);
    const key = Buffer.from(b64, "base64");
    if (key.length !== 32)
      throw new SecretsError(
        "bad_key_ring",
        `SECRETS_KEYS entry ${i + 1}: key must be exactly 32 bytes`,
      );
    const version = Number(versionText);
    const name = `${id}:${version}`;
    if (keys.has(name)) throw new SecretsError("bad_key_ring", `SECRETS_KEYS has ${name} twice`);
    keys.set(name, { id, version, key });
  });

  const active = keys.get(activeText.trim());
  if (!active)
    throw new SecretsError(
      "bad_key_ring",
      "SECRETS_ACTIVE_KEY is not in SECRETS_KEYS (format id:version)",
    );

  return {
    active,
    find: (id, version) => keys.get(`${id}:${version}`),
    describe: () =>
      [...keys.values()].map((k) => ({ id: k.id, version: k.version, active: k === active })),
  };
}
