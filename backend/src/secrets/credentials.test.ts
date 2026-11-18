import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { FakeCredentialsDb } from "../test-support/fake-credentials-db.js";
import { CredentialError, pgCredentialStore, rewrapStaleCredentials } from "./credentials.js";
import type { CredentialActor } from "./credentials.js";
import { SecretsError, parseKeyRing } from "./keyring.js";

const SHOP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SHOP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ACC_A1 = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const ACC_A2 = "a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2";
const ACC_B1 = "b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1";
const USER_A = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const user: CredentialActor = { type: "user", id: USER_A };
const system: CredentialActor = { type: "system" };

const K1 = randomBytes(32).toString("base64");
const K2 = randomBytes(32).toString("base64");
const ring1 = parseKeyRing(`main:1:${K1}`, "main:1");
const ring12 = parseKeyRing(`main:1:${K1},main:2:${K2}`, "main:2");
const ring2 = parseKeyRing(`main:2:${K2}`, "main:2");

let db: FakeCredentialsDb;
beforeEach(() => {
  db = new FakeCredentialsDb();
  db.addAccount(SHOP_A, ACC_A1);
  db.addAccount(SHOP_A, ACC_A2);
  db.addAccount(SHOP_B, ACC_B1);
});

describe("put and get", () => {
  it("stores an encrypted secret and reads it back (user and system actors)", async () => {
    const store = pgCredentialStore(db.tx, ring1);
    expect(await store.put(SHOP_A, ACC_A1, "EAAG-secret-token", user)).toBe(true);
    expect(await store.get(SHOP_A, ACC_A1, user)).toBe("EAAG-secret-token");
    expect(await store.get(SHOP_A, ACC_A1, system)).toBe("EAAG-secret-token");
  });

  it("never stores the plaintext", async () => {
    const store = pgCredentialStore(db.tx, ring1);
    await store.put(SHOP_A, ACC_A1, "plain-text-should-not-appear", user);
    const row = db.creds.get(ACC_A1)!;
    for (const b of [row.ciphertext, row.nonce, row.wrapped_key, row.wrap_nonce]) {
      expect(b!.toString("latin1")).not.toContain("plain-text-should-not-appear");
    }
  });

  it("returns false when the secret is replaced, and the new value wins", async () => {
    const store = pgCredentialStore(db.tx, ring1);
    await store.put(SHOP_A, ACC_A1, "one", user);
    expect(await store.put(SHOP_A, ACC_A1, "two", user)).toBe(false);
    expect(await store.get(SHOP_A, ACC_A1, user)).toBe("two");
  });

  it("uses the shop transaction of the actor (user: user and shop, system: shop only)", async () => {
    const store = pgCredentialStore(db.tx, ring1);
    await store.put(SHOP_A, ACC_A1, "x", user);
    await store.put(SHOP_A, ACC_A2, "y", system);
    expect(db.contexts).toEqual([
      { user: USER_A, shop: SHOP_A },
      { user: null, shop: SHOP_A },
    ]);
  });

  it("refuses an unknown integration account", async () => {
    const store = pgCredentialStore(db.tx, ring1);
    await expect(
      store.put(SHOP_A, "d0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d0", "x", user),
    ).rejects.toBeInstanceOf(CredentialError);
  });

  it("does not let shop A write or read the account of shop B", async () => {
    const store = pgCredentialStore(db.tx, ring1);
    await expect(store.put(SHOP_A, ACC_B1, "x", user)).rejects.toBeInstanceOf(CredentialError);
    await store.put(SHOP_B, ACC_B1, "b-secret", system);
    expect(await store.get(SHOP_A, ACC_B1, user)).toBeNull();
    expect(await store.get(SHOP_B, ACC_B1, system)).toBe("b-secret");
  });

  it("returns null when nothing is stored", async () => {
    expect(await pgCredentialStore(db.tx, ring1).get(SHOP_A, ACC_A1, user)).toBeNull();
  });

  it("a row moved to another account does not decrypt", async () => {
    const store = pgCredentialStore(db.tx, ring1);
    await store.put(SHOP_A, ACC_A1, "a1-secret", user);
    await store.put(SHOP_A, ACC_A2, "a2-secret", user);
    db.creds.set(ACC_A2, { ...db.creds.get(ACC_A1)! });
    await expect(store.get(SHOP_A, ACC_A2, user)).rejects.toBeInstanceOf(SecretsError);
  });
});

describe("audit", () => {
  it("writes an audit row in the same transaction, with labels only", async () => {
    const store = pgCredentialStore(db.tx, ring1);
    await store.put(SHOP_A, ACC_A1, "super-secret-value", user, "req-9");
    expect(db.audits).toHaveLength(1);
    const a = db.audits[0]!;
    expect(a.action).toBe("integration.credential.set");
    expect(a.actor_type).toBe("user");
    expect(a.actor_id).toBe(USER_A);
    expect(a.entity_id).toBe(ACC_A1);
    expect(a.after).toEqual({ created: true, key_id: "main", key_version: 1 });
    expect(JSON.stringify(db.audits)).not.toContain("super-secret-value");
  });

  it("rolls the credential back when the audit write fails (fail closed)", async () => {
    const store = pgCredentialStore(db.tx, ring1);
    db.failAudit = true;
    await expect(store.put(SHOP_A, ACC_A1, "x", user)).rejects.toThrow("audit write failed");
    expect(db.creds.size).toBe(0);
    expect(db.audits).toHaveLength(0);
  });

  it("does not audit reads", async () => {
    const store = pgCredentialStore(db.tx, ring1);
    await store.put(SHOP_A, ACC_A1, "x", user);
    await store.get(SHOP_A, ACC_A1, system);
    expect(db.audits).toHaveLength(1);
  });
});

describe("revoke", () => {
  it("wipes the secret at once and audits once", async () => {
    const store = pgCredentialStore(db.tx, ring1);
    await store.put(SHOP_A, ACC_A1, "x", user);
    expect(await store.revoke(SHOP_A, ACC_A1, user)).toBe(true);
    const row = db.creds.get(ACC_A1)!;
    expect(row.ciphertext).toBeNull();
    expect(row.wrapped_key).toBeNull();
    expect(await store.get(SHOP_A, ACC_A1, user)).toBeNull();
    expect(await store.revoke(SHOP_A, ACC_A1, user)).toBe(false);
    expect(db.audits.map((a) => a.action)).toEqual([
      "integration.credential.set",
      "integration.credential.revoke",
    ]);
  });

  it("returns false and audits nothing when there is nothing to revoke", async () => {
    expect(await pgCredentialStore(db.tx, ring1).revoke(SHOP_A, ACC_A1, user)).toBe(false);
    expect(db.audits).toHaveLength(0);
  });

  it("a new put after revoke makes the credential live again", async () => {
    const store = pgCredentialStore(db.tx, ring1);
    await store.put(SHOP_A, ACC_A1, "old", user);
    await store.revoke(SHOP_A, ACC_A1, user);
    await store.put(SHOP_A, ACC_A1, "new", user);
    expect(await store.get(SHOP_A, ACC_A1, user)).toBe("new");
  });
});

describe("master key rotation", () => {
  async function seed(): Promise<void> {
    const store = pgCredentialStore(db.tx, ring1);
    await store.put(SHOP_A, ACC_A1, "secret-a1", user);
    await store.put(SHOP_A, ACC_A2, "secret-a2", user);
    await store.put(SHOP_B, ACC_B1, "secret-b1", system);
  }

  it("re-wraps every credential in every shop, keeps the ciphertext, and the old key can then be removed", async () => {
    await seed();
    const before = db.creds.get(ACC_A1)!.ciphertext!;
    const result = await rewrapStaleCredentials(db.tx, ring12, 100);
    expect(result).toEqual({ rewrapped: 3, failed: [], moreMayRemain: false });
    for (const row of db.creds.values()) expect(row.key_version).toBe(2);
    expect(db.creds.get(ACC_A1)!.ciphertext!.equals(before)).toBe(true);
    // with only the NEW key in the ring everything still opens
    const store2 = pgCredentialStore(db.tx, ring2);
    expect(await store2.get(SHOP_A, ACC_A1, system)).toBe("secret-a1");
    expect(await store2.get(SHOP_A, ACC_A2, system)).toBe("secret-a2");
    expect(await store2.get(SHOP_B, ACC_B1, system)).toBe("secret-b1");
  });

  it("audits each re-wrap as a system action with key labels", async () => {
    await seed();
    await rewrapStaleCredentials(db.tx, ring12, 100);
    const rows = db.audits.filter((a) => a.action === "integration.credential.rewrap");
    expect(rows).toHaveLength(3);
    expect(rows[0]!.actor_type).toBe("system");
    expect(rows[0]!.before).toEqual({ key_id: "main", key_version: 1 });
    expect(rows[0]!.after).toEqual({ key_id: "main", key_version: 2 });
  });

  it("a second run finds nothing to do", async () => {
    await seed();
    await rewrapStaleCredentials(db.tx, ring12, 100);
    expect(await rewrapStaleCredentials(db.tx, ring12, 100)).toEqual({
      rewrapped: 0,
      failed: [],
      moreMayRemain: false,
    });
  });

  it("works in batches and says when more may remain", async () => {
    await seed();
    const first = await rewrapStaleCredentials(db.tx, ring12, 2);
    expect(first.rewrapped).toBe(2);
    expect(first.moreMayRemain).toBe(true);
    const second = await rewrapStaleCredentials(db.tx, ring12, 2);
    expect(second.rewrapped).toBe(1);
    expect(second.moreMayRemain).toBe(false);
  });

  it("skips revoked credentials", async () => {
    await seed();
    await pgCredentialStore(db.tx, ring1).revoke(SHOP_A, ACC_A2, user);
    const result = await rewrapStaleCredentials(db.tx, ring12, 100);
    expect(result.rewrapped).toBe(2);
  });

  it("reports unknown_key (and changes nothing) when the old key was removed too early", async () => {
    await seed();
    const before = db.creds.get(ACC_A1)!.wrapped_key!;
    const result = await rewrapStaleCredentials(db.tx, ring2, 100);
    expect(result.rewrapped).toBe(0);
    expect(result.failed).toHaveLength(3);
    expect(result.failed.every((f) => f.code === "unknown_key")).toBe(true);
    expect(db.creds.get(ACC_A1)!.wrapped_key!.equals(before)).toBe(true);
    expect(JSON.stringify(result)).not.toContain("secret-a1");
  });

  it("one failing credential does not stop the others", async () => {
    await seed();
    db.creds.get(ACC_A1)!.wrapped_key = Buffer.alloc(48); // damaged row
    const result = await rewrapStaleCredentials(db.tx, ring12, 100);
    expect(result.rewrapped).toBe(2);
    expect(result.failed).toEqual([{ shopId: SHOP_A, accountId: ACC_A1, code: "decrypt_failed" }]);
  });
});
