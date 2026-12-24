import type { Queryable, TxRunner } from "../db/pool.js";

interface CredRow {
  shop_id: string;
  ciphertext: Buffer | null;
  nonce: Buffer | null;
  wrapped_key: Buffer | null;
  wrap_nonce: Buffer | null;
  key_id: string;
  key_version: number;
  revoked: boolean;
}

export interface AuditRow {
  shop_id: string;
  actor_type: string;
  actor_id: string | null;
  action: string;
  entity_id: string | null;
  before: unknown;
  after: unknown;
}

/**
 * In-memory stand-in for the credentials and audit tables, used only in tests. It recognizes the tagged
 * statements of credentials.ts, rolls everything back when a transaction fails, and mimics the two
 * database rules that matter here: the audit row must name the shop of the transaction, and a user row
 * must name the user of the transaction. It does NOT test the SQL itself (supabase/tests does).
 */
export class FakeCredentialsDb {
  readonly accounts = new Set<string>(); // "shopId:accountId"
  creds = new Map<string, CredRow>(); // accountId -> row
  audits: AuditRow[] = [];
  failAudit = false;
  readonly contexts: { user: string | null; shop: string | null }[] = [];

  addAccount(shopId: string, accountId: string): void {
    this.accounts.add(`${shopId}:${accountId}`);
  }

  readonly tx: TxRunner = {
    inUserTx: (userId, fn) => this.run(userId, null, fn),
    inShopTx: (userId, shopId, fn) => this.run(userId, shopId, fn),
    inJobTx: (shopId, fn) => this.run(null, shopId, fn),
    inAgentTx: (shopId, fn) => this.run(null, shopId, fn),
  };

  private async run<T>(
    user: string | null,
    shop: string | null,
    fn: (q: Queryable) => Promise<T>,
  ): Promise<T> {
    this.contexts.push({ user, shop });
    const credsBefore = new Map([...this.creds].map(([k, v]) => [k, { ...v }]));
    const auditsBefore = [...this.audits];
    try {
      return await fn(this.queryable(user, shop));
    } catch (err) {
      this.creds = credsBefore;
      this.audits = auditsBefore;
      throw err;
    }
  }

  private queryable(user: string | null, shop: string | null): Queryable {
    return {
      query: (text, values = []) => {
        const out = this.exec(text, values, user, shop);
        return Promise.resolve({ rows: out as never[], rowCount: out.length });
      },
    };
  }

  private live(accountId: string, shopId: string): CredRow | undefined {
    const row = this.creds.get(accountId);
    return row && row.shop_id === shopId && !row.revoked ? row : undefined;
  }

  private exec(
    text: string,
    v: unknown[],
    user: string | null,
    shop: string | null,
  ): Record<string, unknown>[] {
    if (text.includes("insert into public.audit_logs")) {
      if (this.failAudit) throw new Error("audit write failed");
      const [shopId, actorType, actorId, , , action, , entityId, before, after] = v as [
        string,
        string,
        string | null,
        unknown,
        unknown,
        string,
        string,
        string | null,
        string | null,
        string | null,
      ];
      if (shopId !== shop) throw new Error("RLS: audit row for another shop");
      if (actorType === "user" && actorId !== user)
        throw new Error("RLS: audit row names another user");
      this.audits.push({
        shop_id: shopId,
        actor_type: actorType,
        actor_id: actorId,
        action,
        entity_id: entityId,
        before: before === null ? null : JSON.parse(before),
        after: after === null ? null : JSON.parse(after),
      });
      return [];
    }
    if (text.includes("/*cred:put*/")) {
      const [accountId, shopId, ct, nonce, wk, wn, kid, kv] = v as [
        string,
        string,
        Buffer,
        Buffer,
        Buffer,
        Buffer,
        string,
        number,
      ];
      if (shopId !== shop) throw new Error("RLS: credential row for another shop");
      if (!this.accounts.has(`${shopId}:${accountId}`))
        throw Object.assign(new Error("fk"), { code: "23503" });
      const existing = this.creds.get(accountId);
      if (existing && existing.shop_id !== shopId) return [];
      this.creds.set(accountId, {
        shop_id: shopId,
        ciphertext: ct,
        nonce,
        wrapped_key: wk,
        wrap_nonce: wn,
        key_id: kid,
        key_version: kv,
        revoked: false,
      });
      return [{ inserted: !existing }];
    }
    if (text.includes("/*cred:get*/") || text.includes("/*cred:lock*/")) {
      const [accountId, shopId] = v as [string, string];
      if (shopId !== shop) return [];
      const r = this.live(accountId, shopId);
      return r
        ? [
            {
              ciphertext: r.ciphertext,
              nonce: r.nonce,
              wrapped_key: r.wrapped_key,
              wrap_nonce: r.wrap_nonce,
              key_id: r.key_id,
              key_version: r.key_version,
            },
          ]
        : [];
    }
    if (text.includes("/*cred:revoke*/")) {
      const [accountId, shopId] = v as [string, string];
      const r = shopId === shop ? this.live(accountId, shopId) : undefined;
      if (!r) return [];
      Object.assign(r, {
        ciphertext: null,
        nonce: null,
        wrapped_key: null,
        wrap_nonce: null,
        revoked: true,
      });
      return [{ integration_account_id: accountId }];
    }
    if (text.includes("/*cred:stale*/")) {
      const [kid, kv, limit] = v as [string, number, number];
      return [...this.creds]
        .filter(([, r]) => !r.revoked && (r.key_id !== kid || r.key_version !== kv))
        .slice(0, limit)
        .map(([id, r]) => ({ shop_id: r.shop_id, integration_account_id: id }));
    }
    if (text.includes("/*cred:rewrap*/")) {
      const [accountId, shopId, wk, wn, kid, kv, oldKid, oldKv] = v as [
        string,
        string,
        Buffer,
        Buffer,
        string,
        number,
        string,
        number,
      ];
      const r = shopId === shop ? this.live(accountId, shopId) : undefined;
      if (!r || r.key_id !== oldKid || r.key_version !== oldKv) return [];
      Object.assign(r, { wrapped_key: wk, wrap_nonce: wn, key_id: kid, key_version: kv });
      return [{ integration_account_id: accountId }];
    }
    throw new Error(`fake db: unknown statement ${text.slice(0, 60)}`);
  }
}
