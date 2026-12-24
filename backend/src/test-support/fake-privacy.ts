import { DEFAULT_RETENTION } from "@chatdukan/shared";
import type { ConsentEntry, DataRequest, RetentionSettings } from "@chatdukan/shared";
import type { Queryable, TxRunner } from "../db/pool.js";
import type { CustomerDirectory } from "../modules/privacy/directory.js";
import { RequestInProgressError } from "../modules/privacy/repo.js";
import type { PrivacyRepo } from "../modules/privacy/repo.js";

export interface RecordedAudit {
  shop_id: string;
  actor_type: string;
  actor_id: string | null;
  action: string;
  entity_id: string | null;
  before: unknown;
  after: unknown;
}

let counter = 0;
const uuid = (): string => {
  counter += 1;
  return `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`;
};

/**
 * In-memory stand-in for the privacy tables, used only in tests. Transactions roll back everything when the work fails
 * (also state that handlers changed through `state`). It mimics the rules that matter: one open request per customer
 * and kind, the status order, and "an audit row must name the shop of the transaction". It does NOT test the SQL.
 */
export class FakePrivacyEnv {
  settings = new Map<string, RetentionSettings>();
  consents: (ConsentEntry & { shop_id: string })[] = [];
  requests: (DataRequest & { shop_id: string })[] = [];
  audits: RecordedAudit[] = [];
  customers = new Set<string>(); // "shopId:customerId"
  shops: string[] = [];
  /** Free state for fake handlers, rolled back with everything else. */
  state: Record<string, unknown> = {};
  failAudit = false;
  contexts: { kind: "shop" | "job"; userId: string | null; shopId: string | null }[] = [];
  private consentId = 0;

  addCustomer(shopId: string, customerId: string): void {
    this.customers.add(`${shopId}:${customerId}`);
  }

  readonly directory: CustomerDirectory = {
    exists: (_q, shopId, customerId) =>
      Promise.resolve(this.customers.has(`${shopId}:${customerId}`)),
  };

  readonly repo: PrivacyRepo = {
    getSettings: (_q, shopId) => Promise.resolve(this.settings.get(shopId) ?? null),
    upsertSettings: (_q, shopId, _userId, s) => {
      this.settings.set(shopId, { ...s });
      return Promise.resolve();
    },
    insertConsent: (_q, e) => {
      this.consentId += 1;
      const entry = {
        id: String(this.consentId),
        shop_id: e.shopId,
        subject_type: "customer" as const,
        customer_id: e.customerId,
        user_id: null,
        purpose: e.purpose as ConsentEntry["purpose"],
        granted: e.granted,
        channel: e.channel as ConsentEntry["channel"],
        text_version: e.textVersion,
        source: "merchant_recorded" as const,
        created_at: "2026-11-03T10:00:00.000Z",
      };
      this.consents.push(entry);
      return Promise.resolve(entry);
    },
    listConsents: (_q, shopId, o) =>
      Promise.resolve(
        this.consents
          .filter(
            (c) =>
              c.shop_id === shopId &&
              (o.customerId === null || c.customer_id === o.customerId) &&
              (o.before === null || BigInt(c.id) < BigInt(o.before)),
          )
          .sort((a, b) => Number(BigInt(b.id) - BigInt(a.id)))
          .slice(0, o.limit),
      ),
    insertRequest: (_q, r) => {
      if (
        this.requests.some(
          (x) =>
            x.shop_id === r.shopId &&
            x.type === r.type &&
            x.customer_id === r.customerId &&
            ["requested", "processing"].includes(x.status),
        )
      ) {
        return Promise.reject(new RequestInProgressError());
      }
      const row = {
        id: uuid(),
        shop_id: r.shopId,
        type: r.type,
        customer_id: r.customerId,
        status: "requested" as const,
        requested_by: r.requestedBy,
        requested_at: new Date(Date.UTC(2026, 10, 3, 10, 0, this.requests.length)).toISOString(),
        started_at: null,
        completed_at: null,
        failure_code: null,
        result: {},
      };
      this.requests.push(row);
      return Promise.resolve({ ...row });
    },
    setRequestStatus: (_q, shopId, id, status, extra) => {
      const r = this.requests.find((x) => x.id === id && x.shop_id === shopId);
      if (!r) return Promise.reject(new Error("data request not found"));
      const ok =
        (r.status === "requested" && ["processing", "cancelled"].includes(status)) ||
        (r.status === "processing" && ["completed", "failed"].includes(status));
      if (!ok)
        return Promise.reject(new Error(`data request cannot go from ${r.status} to ${status}`));
      r.status = status;
      if (status === "processing") r.started_at = "2026-11-03T10:00:01.000Z";
      if (status !== "processing") r.completed_at = "2026-11-03T10:00:02.000Z";
      if (extra?.failureCode) r.failure_code = extra.failureCode;
      if (extra?.result) r.result = extra.result;
      return Promise.resolve({ ...r });
    },
    getRequest: (_q, shopId, id) =>
      Promise.resolve(this.requests.find((x) => x.id === id && x.shop_id === shopId) ?? null),
    listRequests: (_q, shopId, o) =>
      Promise.resolve(
        this.requests
          .filter((x) => x.shop_id === shopId && (o.before === null || x.requested_at < o.before))
          .sort((a, b) => (a.requested_at < b.requested_at ? 1 : -1))
          .slice(0, o.limit),
      ),
  };

  readonly tx: TxRunner = {
    inUserTx: (userId, fn) => this.run({ kind: "shop", userId, shopId: null }, fn),
    inShopTx: (userId, shopId, fn) => this.run({ kind: "shop", userId, shopId }, fn),
    inJobTx: (shopId, fn) => this.run({ kind: "job", userId: null, shopId }, fn),
    inAgentTx: (shopId, fn) => this.run({ kind: "job", userId: null, shopId }, fn),
  };

  private async run<T>(
    ctx: { kind: "shop" | "job"; userId: string | null; shopId: string | null },
    fn: (q: Queryable) => Promise<T>,
  ): Promise<T> {
    this.contexts.push(ctx);
    const snap = {
      settings: new Map([...this.settings].map(([k, v]) => [k, { ...v }])),
      consents: this.consents.map((c) => ({ ...c })),
      requests: this.requests.map((r) => ({ ...r })),
      audits: [...this.audits],
      state: structuredClone(this.state),
    };
    try {
      return await fn(this.queryable(ctx));
    } catch (err) {
      this.settings = snap.settings;
      this.consents = snap.consents;
      this.requests = snap.requests;
      this.audits = snap.audits;
      this.state = snap.state;
      throw err;
    }
  }

  private queryable(ctx: { shopId: string | null }): Queryable {
    return {
      query: (text, values = []) => {
        if (text.includes("insert into public.audit_logs")) {
          if (this.failAudit) return Promise.reject(new Error("audit write failed"));
          const v = values as [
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
          if (v[0] !== ctx.shopId)
            return Promise.reject(new Error("RLS: audit row for another shop"));
          this.audits.push({
            shop_id: v[0],
            actor_type: v[1],
            actor_id: v[2],
            action: v[5],
            entity_id: v[7],
            before: v[8] === null ? null : JSON.parse(v[8]),
            after: v[9] === null ? null : JSON.parse(v[9]),
          });
          return Promise.resolve({ rows: [] as never[], rowCount: 1 });
        }
        if (text.includes("from public.consent_records") && text.includes("customer_id = $2")) {
          const [shop, customer] = values as [string, string];
          const rows = this.consents
            .filter((c) => c.shop_id === shop && c.customer_id === customer)
            .map((c) => ({
              purpose: c.purpose,
              granted: c.granted,
              channel: c.channel,
              text_version: c.text_version,
              source: c.source,
              created_at: new Date(c.created_at),
            }));
          return Promise.resolve({ rows: rows as never[], rowCount: rows.length });
        }
        // Phase 17: provider events linked to a customer. Nothing links an event to a customer yet, so there is never a row.
        if (text.includes("from private.webhook_events") && text.includes("customer_id = $2"))
          return Promise.resolve({ rows: [] as never[], rowCount: 0 });
        if (text.includes("update private.webhook_events") && text.includes("customer_id = $2"))
          return Promise.resolve({ rows: [] as never[], rowCount: 0 });
        if (text.includes("/*privacy:shops*/")) {
          const [after, limit] = values as [string | null, number];
          const rows = this.shops
            .filter((s) => after === null || s > after)
            .sort()
            .slice(0, limit)
            .map((s) => ({ shop_id: s }));
          return Promise.resolve({ rows: rows as never[], rowCount: rows.length });
        }
        return Promise.reject(new Error(`fake privacy db: unknown statement ${text.slice(0, 60)}`));
      },
    };
  }
}

export { DEFAULT_RETENTION };
