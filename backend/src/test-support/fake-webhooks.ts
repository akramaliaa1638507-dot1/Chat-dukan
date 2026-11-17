import type { IncomingHttpHeaders } from "node:http";
import type { Queryable } from "../db/pool.js";
import { WebhookParseError } from "../webhooks/provider.js";
import type { HmacScheme, WebhookProvider } from "../webhooks/provider.js";
import type {
  AcceptInput,
  AcceptResult,
  ClaimedEvent,
  FailOutcome,
  ResolvedAccount,
  WebhookEventRow,
  WebhookInboxRepo,
} from "../webhooks/repo.js";
import type { WebhookSecretResolver } from "../webhooks/secrets.js";
import { signForTest } from "../webhooks/signature.js";
import type { FakePrivacyEnv } from "./fake-privacy.js";

export interface FakeAccount {
  id: string;
  shop_id: string;
  provider_key: string;
  external_account_id: string;
  status: "pending" | "connected" | "error" | "disabled" | "revoked";
}
export interface FakeEvent {
  id: string;
  provider_key: string;
  dedupe_key: string;
  event_type: string;
  integration_account_id: string | null;
  shop_id: string | null;
  external_account_id: string | null;
  customer_id: string | null;
  body_sha256: string;
  payload: unknown;
  occurred_at: string | null;
  status: "accepted" | "processing" | "processed" | "failed" | "dead";
  attempts: number;
  next_attempt_at: number;
  locked_until: number | null;
  last_error: string | null;
  processed_at: number | null;
  payload_purged_at: number | null;
  received_at: number;
}
interface Store {
  accounts: FakeAccount[];
  events: FakeEvent[];
  seq: number;
}
export interface FakeClock {
  now: number;
}

const sqlError = (code: string, message: string) => Object.assign(new Error(message), { code });

/**
 * In-memory stand-in for migration 15's functions, used only in tests. It keeps the rules the code relies on: only a verified,
 * well formed event gets in, a duplicate returns the first row, a resolved event must name a connected account of that shop and
 * provider, claiming leases only resolved due events, a lease that ran out counts as an attempt, dead after the maximum, and
 * blanking touches only finished events. State lives in the privacy environment, so a failed transaction rolls it back.
 * It does NOT test the SQL (supabase/tests/webhooks.sql does).
 */
export class FakeWebhookInbox implements WebhookInboxRepo {
  constructor(
    private readonly env: FakePrivacyEnv,
    readonly clock: FakeClock = { now: Date.UTC(2026, 10, 11, 10, 0, 0) },
  ) {}

  get store(): Store {
    return (this.env.state["webhooks"] ??= { accounts: [], events: [], seq: 0 }) as Store;
  }

  addAccount(a: Omit<FakeAccount, "status"> & { status?: FakeAccount["status"] }): void {
    this.store.accounts.push({ status: "connected", ...a });
  }

  get events(): FakeEvent[] {
    return this.store.events;
  }

  eventByDedupe(key: string): FakeEvent | undefined {
    return this.store.events.find((e) => e.dedupe_key === key);
  }

  resolveAccount(
    _q: Queryable,
    providerKey: string,
    externalAccountId: string,
  ): Promise<ResolvedAccount[]> {
    return Promise.resolve(
      this.store.accounts
        .filter(
          (a) =>
            a.provider_key === providerKey &&
            a.external_account_id === externalAccountId &&
            a.status === "connected",
        )
        .slice(0, 2)
        .map((a) => ({ integration_account_id: a.id, shop_id: a.shop_id })),
    );
  }

  accept(_q: Queryable, i: AcceptInput): Promise<AcceptResult> {
    if ((i.integrationAccountId === null) !== (i.shopId === null))
      return Promise.reject(
        sqlError("42501", "resolved to a shop and an account together, or neither"),
      );
    if (i.integrationAccountId !== null) {
      const ok = this.store.accounts.some(
        (a) =>
          a.id === i.integrationAccountId &&
          a.shop_id === i.shopId &&
          a.provider_key === i.providerKey &&
          a.status === "connected",
      );
      if (!ok)
        return Promise.reject(
          sqlError("42501", "account does not belong to this shop and provider"),
        );
    }
    if (
      !/^[0-9a-f]{64}$/.test(i.bodySha256) ||
      i.dedupeKey.length < 1 ||
      i.dedupeKey.length > 200 ||
      i.eventType.length < 1 ||
      i.eventType.length > 100
    ) {
      return Promise.reject(sqlError("23514", "check violation"));
    }
    const existing = this.store.events.find(
      (e) => e.provider_key === i.providerKey && e.dedupe_key === i.dedupeKey,
    );
    if (existing) return Promise.resolve({ id: existing.id, inserted: false });
    this.store.seq += 1;
    const id = `00000000-0000-4000-9000-${String(this.store.seq).padStart(12, "0")}`;
    this.store.events.push({
      id,
      provider_key: i.providerKey,
      dedupe_key: i.dedupeKey,
      event_type: i.eventType,
      integration_account_id: i.integrationAccountId,
      shop_id: i.shopId,
      external_account_id: i.externalAccountId,
      customer_id: null,
      body_sha256: i.bodySha256,
      payload: i.payload,
      occurred_at: i.occurredAt ? i.occurredAt.toISOString() : null,
      status: "accepted",
      attempts: 0,
      next_attempt_at: this.clock.now,
      locked_until: null,
      last_error: null,
      processed_at: null,
      payload_purged_at: null,
      received_at: this.clock.now,
    });
    return Promise.resolve({ id, inserted: true });
  }

  claim(
    _q: Queryable,
    limit: number,
    leaseSeconds: number,
    maxAttempts: number,
  ): Promise<ClaimedEvent[]> {
    if (
      limit < 1 ||
      limit > 200 ||
      leaseSeconds < 5 ||
      leaseSeconds > 3600 ||
      maxAttempts < 1 ||
      maxAttempts > 50
    )
      return Promise.reject(sqlError("22023", "claim limits out of range"));
    const now = this.clock.now;
    for (const e of this.store.events) {
      if (
        e.status === "processing" &&
        e.locked_until !== null &&
        e.locked_until < now &&
        e.attempts >= maxAttempts
      ) {
        e.status = "dead";
        e.locked_until = null;
        e.last_error = "lease expired too many times";
      }
    }
    const due = this.store.events
      .filter(
        (e) =>
          e.shop_id !== null &&
          e.attempts < maxAttempts &&
          (((e.status === "accepted" || e.status === "failed") && e.next_attempt_at <= now) ||
            (e.status === "processing" && e.locked_until !== null && e.locked_until < now)),
      )
      .sort((a, b) => a.next_attempt_at - b.next_attempt_at || a.received_at - b.received_at)
      .slice(0, limit);
    return Promise.resolve(
      due.map((e) => {
        e.status = "processing";
        e.locked_until = now + leaseSeconds * 1000;
        e.attempts += 1;
        return {
          id: e.id,
          provider_key: e.provider_key,
          shop_id: e.shop_id as string,
          event_type: e.event_type,
          attempts: e.attempts,
        };
      }),
    );
  }

  /** Like the real read: only events of the shop of the transaction (row level security). */
  get(_q: Queryable, id: string): Promise<WebhookEventRow | null> {
    const shopId = this.env.contexts.at(-1)?.shopId ?? null;
    const e = this.store.events.find(
      (x) => x.id === id && x.shop_id !== null && shopId !== null && x.shop_id === shopId,
    );
    if (!e) return Promise.resolve(null);
    return Promise.resolve({
      id: e.id,
      providerKey: e.provider_key,
      shopId: e.shop_id as string,
      eventType: e.event_type,
      status: e.status,
      attempts: e.attempts,
      payload: e.payload,
    });
  }

  complete(_q: Queryable, id: string): Promise<boolean> {
    const e = this.store.events.find((x) => x.id === id && x.status === "processing");
    if (!e) return Promise.resolve(false);
    e.status = "processed";
    e.processed_at = this.clock.now;
    e.locked_until = null;
    e.last_error = null;
    return Promise.resolve(true);
  }

  fail(
    _q: Queryable,
    id: string,
    error: string,
    retryAfterSeconds: number,
    permanent: boolean,
    maxAttempts: number,
  ): Promise<FailOutcome> {
    if (retryAfterSeconds < 0 || retryAfterSeconds > 86_400 || maxAttempts < 1)
      return Promise.reject(sqlError("22023", "fail limits out of range"));
    const e = this.store.events.find((x) => x.id === id && x.status === "processing");
    if (!e) return Promise.resolve("ignored");
    e.status = permanent || e.attempts >= maxAttempts ? "dead" : "failed";
    e.locked_until = null;
    e.next_attempt_at = this.clock.now + retryAfterSeconds * 1000;
    e.last_error = error.slice(0, 500);
    return Promise.resolve(e.status);
  }

  purgePayloads(_q: Queryable, olderThanDays: number): Promise<number> {
    if (olderThanDays < 7)
      return Promise.reject(sqlError("22023", "retention below 7 days is refused"));
    const cutoff = this.clock.now - olderThanDays * 86_400_000;
    let n = 0;
    for (const e of this.store.events) {
      if (
        e.payload_purged_at === null &&
        (e.status === "processed" || e.status === "dead") &&
        (e.processed_at ?? e.received_at) < cutoff
      ) {
        e.payload = {};
        e.payload_purged_at = this.clock.now;
        n += 1;
      }
    }
    return Promise.resolve(n);
  }
}

// ---------------------------------------------------------------- test providers and secrets

export const TEST_SECRET = "test-secret-0123456789";
export const TEST_SECRET_OLD = "old-secret-0123456789a";

/** App scope, HMAC SHA-256 in hex over `${timestamp}.${body}`, replay window of 5 minutes. A made-up provider: nothing here describes a real one. */
export const TEST_APP_SCHEME: HmacScheme = {
  kind: "hmac",
  algorithm: "sha256",
  signatureHeader: "x-test-signature",
  encoding: "hex",
  prefix: "sha256=",
  signed: "timestamp_dot_body",
  timestamp: { header: "x-test-timestamp", unit: "seconds", toleranceSeconds: 300 },
};

function parseJson(raw: Buffer): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(raw.toString("utf8"));
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new WebhookParseError("body is not a JSON object");
}

const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

export const testAppProvider: WebhookProvider = {
  key: "test_hook",
  secretScope: "app",
  scheme: TEST_APP_SCHEME,
  maxBodyBytes: 4096,
  parse(raw) {
    const b = parseJson(raw);
    const type = str(b["type"]);
    if (!type) throw new WebhookParseError("no type");
    return {
      eventType: type,
      dedupeKey: str(b["id"]),
      externalAccountId: str(b["account"]),
      occurredAt: typeof b["at"] === "number" ? new Date(b["at"]) : null,
      payload: b,
    };
  },
  challenge(query, secrets) {
    return secrets
      .appSecrets("test_hook")
      .then((keys) =>
        keys.length > 0 && query["token"] === keys[0]?.toString("utf8")
          ? { status: 200, body: query["challenge"] ?? "" }
          : null,
      );
  },
};

/** Account scope: the claimed account comes from a header and chooses the secret. Plain body HMAC in base64, no timestamp. */
export const TEST_ACCOUNT_SCHEME: HmacScheme = {
  kind: "hmac",
  algorithm: "sha256",
  signatureHeader: "x-acct-signature",
  encoding: "base64",
  signed: "body",
};

export const testAccountProvider: WebhookProvider = {
  key: "acct_hook",
  secretScope: "account",
  scheme: TEST_ACCOUNT_SCHEME,
  peekAccount: (_raw: Buffer, headers: IncomingHttpHeaders) =>
    typeof headers["x-acct-id"] === "string" ? headers["x-acct-id"] : null,
  parse(raw) {
    const b = parseJson(raw);
    const type = str(b["type"]);
    if (!type) throw new WebhookParseError("no type");
    return {
      eventType: type,
      dedupeKey: str(b["id"]),
      externalAccountId: str(b["account"]),
      occurredAt: null,
      payload: b,
    };
  },
};

export class FakeWebhookSecrets implements WebhookSecretResolver {
  app = new Map<string, string[]>([["test_hook", [TEST_SECRET]]]);
  account = new Map<string, string[]>();

  appSecrets(providerKey: string): Promise<Buffer[]> {
    return Promise.resolve((this.app.get(providerKey) ?? []).map((s) => Buffer.from(s)));
  }

  accountSecrets(a: { integrationAccountId: string }): Promise<Buffer[]> {
    return Promise.resolve(
      (this.account.get(a.integrationAccountId) ?? []).map((s) => Buffer.from(s)),
    );
  }
}

/** Headers and body of a correctly signed test_hook request. `at` is the signed timestamp in whole seconds. */
export function signedTestHook(
  body: string,
  o: { secret?: string; at?: number; now?: number } = {},
): { headers: Record<string, string>; body: string } {
  const at = String(o.at ?? Math.floor((o.now ?? Date.now()) / 1000));
  return {
    body,
    headers: {
      "x-test-timestamp": at,
      "x-test-signature": signForTest(TEST_APP_SCHEME, o.secret ?? TEST_SECRET, body, at),
    },
  };
}

export function signedAccountHook(
  body: string,
  accountId: string,
  secret: string,
): { headers: Record<string, string>; body: string } {
  return {
    body,
    headers: {
      "x-acct-id": accountId,
      "x-acct-signature": signForTest(TEST_ACCOUNT_SCHEME, secret, body),
    },
  };
}
