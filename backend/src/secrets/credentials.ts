import type { Queryable, TxRunner } from "../db/pool.js";
import { writeAudit } from "../audit/audit-log.js";
import type { AuditActor } from "../audit/audit-log.js";
import { openSecret, rewrapSecret, sealSecret } from "./envelope.js";
import type { SealedSecret } from "./envelope.js";
import type { KeyRing } from "./keyring.js";

/**
 * Who may touch credentials. AI agents are NOT in this type on purpose: credentials have no agent
 * executor at all (brief 3.13). The caller (a route or a job) must already have checked
 * `integrations.manage` for a user. This service does not check permissions.
 */
export type CredentialActor = Extract<AuditActor, { type: "user" | "system" }>;

export class CredentialError extends Error {
  readonly code: "account_not_found" | "invalid";
  constructor(code: CredentialError["code"], message: string) {
    super(message);
    this.name = "CredentialError";
    this.code = code;
  }
}

export interface CredentialStore {
  /** Encrypts and stores (or replaces) the secret of one integration account. Audited. Returns true when new. */
  put(
    shopId: string,
    accountId: string,
    secret: string,
    actor: CredentialActor,
    requestId?: string,
  ): Promise<boolean>;
  /**
   * Plaintext for server code that must call the provider. Null when there is none or it was revoked.
   * Never return this to a client, never log it, never put it in an audit row. Reads are not audited
   * (they happen on every message); changes are.
   */
  get(shopId: string, accountId: string, actor: CredentialActor): Promise<string | null>;
  /** Wipes the secret at once. Audited. Returns false when there was nothing to revoke. */
  revoke(
    shopId: string,
    accountId: string,
    actor: CredentialActor,
    requestId?: string,
  ): Promise<boolean>;
}

interface StoredRow {
  ciphertext: Buffer;
  nonce: Buffer;
  wrapped_key: Buffer;
  wrap_nonce: Buffer;
  key_id: string;
  key_version: number;
}

function context(shopId: string, accountId: string): string {
  return `${shopId}:${accountId}`;
}

function toSealed(r: StoredRow): SealedSecret {
  return {
    ciphertext: r.ciphertext,
    nonce: r.nonce,
    wrappedKey: r.wrapped_key,
    wrapNonce: r.wrap_nonce,
    keyId: r.key_id,
    keyVersion: r.key_version,
  };
}

function inActorTx<T>(
  tx: TxRunner,
  shopId: string,
  actor: CredentialActor,
  fn: (q: Queryable) => Promise<T>,
): Promise<T> {
  return actor.type === "user" ? tx.inShopTx(actor.id, shopId, fn) : tx.inJobTx(shopId, fn);
}

const SELECT_LIVE = `select ciphertext, nonce, wrapped_key, wrap_nonce, key_id, key_version
  from private.integration_credentials
  where integration_account_id = $1 and shop_id = $2 and revoked_at is null`;

export function pgCredentialStore(tx: TxRunner, ring: KeyRing): CredentialStore {
  return {
    async put(shopId, accountId, secret, actor, requestId) {
      // Encrypt BEFORE the transaction starts: no waiting inside it, and a bad secret fails early.
      const sealed = sealSecret(ring, secret, context(shopId, accountId));
      try {
        return await inActorTx(tx, shopId, actor, async (q) => {
          const { rows } = await q.query<{ inserted: boolean }>(
            `/*cred:put*/ insert into private.integration_credentials
               (integration_account_id, shop_id, ciphertext, nonce, wrapped_key, wrap_nonce, key_id, key_version)
             values ($1, $2, $3, $4, $5, $6, $7, $8)
             on conflict (integration_account_id) do update set
               ciphertext = excluded.ciphertext, nonce = excluded.nonce, wrapped_key = excluded.wrapped_key,
               wrap_nonce = excluded.wrap_nonce, key_id = excluded.key_id, key_version = excluded.key_version,
               rotated_at = now(), revoked_at = null
             where private.integration_credentials.shop_id = excluded.shop_id
             returning (xmax = 0) as inserted`,
            [
              accountId,
              shopId,
              sealed.ciphertext,
              sealed.nonce,
              sealed.wrappedKey,
              sealed.wrapNonce,
              sealed.keyId,
              sealed.keyVersion,
            ],
          );
          const row = rows[0];
          if (!row) throw new CredentialError("account_not_found", "integration account not found");
          await writeAudit(q, {
            shopId,
            actor,
            action: "integration.credential.set",
            entityType: "integration_account",
            entityId: accountId,
            // Labels only. The secret and the wrapped key never go into an audit row.
            after: { created: row.inserted, key_id: sealed.keyId, key_version: sealed.keyVersion },
            ...(requestId ? { requestId } : {}),
          });
          return row.inserted;
        });
      } catch (err) {
        if (
          typeof err === "object" &&
          err !== null &&
          (err as { code?: string }).code === "23503"
        ) {
          throw new CredentialError("account_not_found", "integration account not found");
        }
        throw err;
      }
    },

    async get(shopId, accountId, actor) {
      const row = await inActorTx(tx, shopId, actor, async (q) => {
        const { rows } = await q.query<StoredRow>(`/*cred:get*/ ${SELECT_LIVE}`, [
          accountId,
          shopId,
        ]);
        return rows[0] ?? null;
      });
      return row ? openSecret(ring, toSealed(row), context(shopId, accountId)) : null;
    },

    revoke(shopId, accountId, actor, requestId) {
      return inActorTx(tx, shopId, actor, async (q) => {
        const { rows } = await q.query(
          `/*cred:revoke*/ update private.integration_credentials
             set revoked_at = now(), ciphertext = null, nonce = null, wrapped_key = null, wrap_nonce = null
           where integration_account_id = $1 and shop_id = $2 and revoked_at is null
           returning integration_account_id`,
          [accountId, shopId],
        );
        if (rows.length === 0) return false;
        await writeAudit(q, {
          shopId,
          actor,
          action: "integration.credential.revoke",
          entityType: "integration_account",
          entityId: accountId,
          ...(requestId ? { requestId } : {}),
        });
        return true;
      });
    },
  };
}

export interface RewrapResult {
  rewrapped: number;
  /** Credentials that could not be re-wrapped. Codes only, never secrets. */
  failed: { shopId: string; accountId: string; code: string }[];
  /** True when the batch was full, so more stale credentials may remain: run again. */
  moreMayRemain: boolean;
}

/**
 * Master key rotation (docs/03 section 5 item 3), one batch. For a worker or a maintenance script.
 *   1. add the new key version to SECRETS_KEYS and make it SECRETS_ACTIVE_KEY (keep the old one in the ring);
 *   2. run this until `moreMayRemain` is false and `failed` is empty;
 *   3. only then remove the old key from SECRETS_KEYS.
 * Removing the old key earlier makes its credentials unreadable (reported as code "unknown_key").
 * Each credential is handled in its own shop transaction, so one failure does not stop the others, and a
 * credential replaced meanwhile by put() is left alone (the update only matches the key it was read with).
 */
export async function rewrapStaleCredentials(
  tx: TxRunner,
  ring: KeyRing,
  limit = 100,
): Promise<RewrapResult> {
  const active = ring.active;
  const stale = await tx.inJobTx(null, async (q) => {
    const { rows } = await q.query<{ shop_id: string; integration_account_id: string }>(
      "/*cred:stale*/ select shop_id, integration_account_id from private.list_stale_credentials($1, $2, $3)",
      [active.id, active.version, limit],
    );
    return rows;
  });

  const result: RewrapResult = { rewrapped: 0, failed: [], moreMayRemain: stale.length >= limit };
  for (const item of stale) {
    const shopId = item.shop_id;
    const accountId = item.integration_account_id;
    try {
      const done = await tx.inJobTx(shopId, async (q) => {
        const { rows } = await q.query<StoredRow>(`/*cred:lock*/ ${SELECT_LIVE} for update`, [
          accountId,
          shopId,
        ]);
        const row = rows[0];
        if (!row) return false; // revoked meanwhile
        if (row.key_id === active.id && row.key_version === active.version) return false; // already done
        const w = rewrapSecret(ring, toSealed(row), context(shopId, accountId));
        const { rows: changed } = await q.query(
          `/*cred:rewrap*/ update private.integration_credentials
             set wrapped_key = $3, wrap_nonce = $4, key_id = $5, key_version = $6, rotated_at = now()
           where integration_account_id = $1 and shop_id = $2 and revoked_at is null and key_id = $7 and key_version = $8
           returning integration_account_id`,
          [
            accountId,
            shopId,
            w.wrappedKey,
            w.wrapNonce,
            w.keyId,
            w.keyVersion,
            row.key_id,
            row.key_version,
          ],
        );
        if (changed.length === 0) return false;
        await writeAudit(q, {
          shopId,
          actor: { type: "system" },
          action: "integration.credential.rewrap",
          entityType: "integration_account",
          entityId: accountId,
          before: { key_id: row.key_id, key_version: row.key_version },
          after: { key_id: w.keyId, key_version: w.keyVersion },
        });
        return true;
      });
      if (done) result.rewrapped += 1;
    } catch (err) {
      const code =
        err instanceof Error && "code" in err && typeof err.code === "string" ? err.code : "error";
      result.failed.push({ shopId, accountId, code });
    }
  }
  return result;
}
