import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROUTES, TABLES } from "../isolation/registry.js";
import { DEFAULT_POLICIES } from "../ratelimit/policy.js";
import { webhookProviders } from "./registry.js";

// Text checks only (no database): they run in CI and fail when the webhook framework loses one of its guard rails.
const migrationsDir = new URL("../../../supabase/migrations/", import.meta.url);
const file = readdirSync(migrationsDir).find((f) => f.endsWith("_webhook_inbox.sql")) ?? "";
const migration = readFileSync(new URL(file, migrationsDir), "utf8");
const migrationCode = migration
  .split("\n")
  .filter((l) => !l.trim().startsWith("--"))
  .join("\n");
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const code = (s: string) =>
  s
    .split("\n")
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join("\n");
const route = code(read("../routes/webhooks.ts"));
const service = code(read("./service.ts"));
const signature = code(read("./signature.ts"));
const app = read("../app.ts");

describe("migration 15", () => {
  it("creates exactly one table, private.webhook_events, and it is in the isolation registry as a tenant table", () => {
    expect([...migrationCode.matchAll(/create table ([a-z_.]+)/gi)].map((m) => m[1])).toEqual([
      "private.webhook_events",
    ]);
    expect(TABLES.find((t) => t.name === "private.webhook_events")).toEqual({
      name: "private.webhook_events",
      kind: "tenant",
      clientRead: false,
    });
  });

  it("an event can only be stored as verified, once per provider and dedupe key, and only for the shop that owns the account", () => {
    expect(migrationCode).toContain(
      "signature_verified boolean not null check (signature_verified)",
    );
    expect(migrationCode).toContain(
      "constraint webhook_events_dedupe_key unique (provider_key, dedupe_key)",
    );
    expect(migrationCode).toContain("foreign key (shop_id, integration_account_id)");
    expect(migrationCode).toContain("on delete cascade");
    expect(migrationCode).toContain("check ((shop_id is null) = (integration_account_id is null))");
    expect(migrationCode).toContain(
      "on conflict on constraint webhook_events_dedupe_key do nothing",
    );
    expect(migrationCode).toMatch(
      /a\.id = p_account and a\.shop_id = p_shop and a\.provider_key = p_provider and a\.status = 'connected'/,
    );
  });

  it("the raw body is not stored: only its hash and the parsed payload", () => {
    expect(migrationCode).toContain("body_sha256 text not null");
    expect(migrationCode).not.toMatch(/\braw_body\b|\bbytea\b/);
  });

  it("every function is security definer with an empty search path, revoked from public, and granted to exactly one role", () => {
    const fns = [...migrationCode.matchAll(/create function (private\.[a-z_]+)\(/g)].map(
      (m) => m[1]!,
    );
    expect(fns.sort()).toEqual([
      "private.accept_webhook_event",
      "private.claim_webhook_events",
      "private.complete_webhook_event",
      "private.fail_webhook_event",
      "private.purge_webhook_payloads",
      "private.resolve_integration_account",
    ]);
    for (const fn of fns) {
      const start = migrationCode.indexOf(`create function ${fn}(`);
      const next = migrationCode.indexOf("create function", start + 10);
      const body = migrationCode.slice(start, next === -1 ? undefined : next);
      expect(body, fn).toMatch(/security definer/);
      expect(body, fn).toMatch(/set search_path = ''/);
      expect(
        [
          ...migrationCode.matchAll(
            new RegExp(`revoke all on function ${fn.replace(".", "\\.")}\\(`, "g"),
          ),
        ],
        fn,
      ).toHaveLength(1);
      const grants = [
        ...migrationCode.matchAll(
          new RegExp(
            `grant execute on function ${fn.replace(".", "\\.")}\\([^)]*\\) to ([a-z_, ]+);`,
            "g",
          ),
        ),
      ];
      expect(grants, fn).toHaveLength(1);
      expect(grants[0]?.[1], fn).toMatch(/^(app_api|app_worker)$/);
    }
  });

  it("the API role can accept and resolve but never claim; the worker can claim but never accept or resolve", () => {
    for (const fn of ["accept_webhook_event", "resolve_integration_account"])
      expect(migrationCode).toMatch(new RegExp(`${fn}\\([^)]*\\) to app_api;`));
    for (const fn of [
      "claim_webhook_events",
      "complete_webhook_event",
      "fail_webhook_event",
      "purge_webhook_payloads",
    ])
      expect(migrationCode).toMatch(new RegExp(`${fn}\\([^)]*\\) to app_worker;`));
  });

  it("backend roles have no direct write on the table except blanking the payload, and the client roles have nothing", () => {
    expect(migrationCode).toContain(
      "revoke all on private.webhook_events from public, anon, authenticated, app_api, app_worker;",
    );
    expect(migrationCode).toContain(
      "grant select on private.webhook_events to app_api, app_worker;",
    );
    expect(migrationCode).toContain(
      "grant update (payload, payload_purged_at) on private.webhook_events to app_api;",
    );
    expect(migrationCode).not.toMatch(/grant[^;]*\b(insert|delete|truncate)\b[^;]*webhook_events/i);
    expect(migrationCode).not.toMatch(/\bgrant\b[^;]*\bto\b[^;]*\b(anon|authenticated)\b/i);
  });

  it("row level security is on and every policy is limited to the shop of the transaction", () => {
    expect(migrationCode).toContain(
      "alter table private.webhook_events enable row level security;",
    );
    const policies = [
      ...migrationCode.matchAll(/create policy [a-z_]+ on private\.webhook_events[^;]*;/g),
    ].map((m) => m[0]);
    expect(policies).toHaveLength(3);
    for (const p of policies) expect(p).toContain("shop_id = private.current_shop_id()");
  });
});

describe("route", () => {
  it("reads the body RAW, never through a JSON parser, and nothing but the provider key comes from the URL", () => {
    expect(route).toContain("express.raw(");
    expect(route).not.toMatch(
      /express\.json|bodyParser|req\.body\.\w|JSON\.parse|requireAuth|requireShop|getAuth|getShop|shopId|req\.query\.shop/,
    );
    expect(route).toContain('req.params["provider"]');
  });

  it("has its own limits in front of the body read: the failure budget first, then the backstop, then the raw parser", () => {
    const post = route.slice(route.indexOf("router.post("), route.indexOf("router.get("));
    expect(post.indexOf("limits.webhookFailures")).toBeGreaterThan(-1);
    expect(post.indexOf("limits.webhookFailures")).toBeLessThan(post.indexOf("limits.webhook,"));
    expect(post.indexOf("limits.webhook,")).toBeLessThan(post.indexOf("rawBody"));
    expect(route).toContain('res.locals["webhookRejected"] = true');
  });

  it("answers 200 only after the ingest call returned (the event is stored first)", () => {
    const post = route.slice(route.indexOf("router.post("), route.indexOf("router.get("));
    expect(post.indexOf("await ingest.ingest(")).toBeLessThan(post.indexOf("res.status(200)"));
  });

  it("is mounted before the global per-IP limit and before every JSON parser, and not under /v1", () => {
    const mount = app.indexOf('app.use("/webhooks"');
    expect(mount).toBeGreaterThan(-1);
    expect(mount).toBeLessThan(app.indexOf("app.use(limits.ip)"));
    expect(mount).toBeLessThan(app.indexOf("express.json("));
    expect(app).not.toContain('"/v1/webhooks');
  });

  it("the registry lists the two provider routes, both without a permission, and only the provider scope uses /webhooks", () => {
    const rows = ROUTES.filter((r) => r.mount === "/webhooks");
    expect(rows.map((r) => `${r.method} ${r.path} ${r.scope}`).sort()).toEqual([
      "GET /:provider provider",
      "POST /:provider provider",
    ]);
    for (const r of rows) expect(r.permission).toBeUndefined();
    expect(ROUTES.filter((r) => r.scope === "provider")).toHaveLength(2);
  });

  it("no route reaches the claim, complete, fail or purge side of the inbox (the worker of phase 18 does)", () => {
    const routesDir = new URL("../routes/", import.meta.url);
    for (const f of readdirSync(routesDir).filter(
      (x) => x.endsWith(".ts") && !x.endsWith(".test.ts"),
    )) {
      expect(read(`../routes/${f}`), f).not.toMatch(
        /createWebhookInbox|claim_webhook_events|\.claim\(|purgePayloads/,
      );
    }
  });
});

describe("service and signature", () => {
  it("verifies before it parses, before it resolves an app-scoped shop and before it stores", () => {
    const body = service.slice(service.indexOf("async function verifiedParse"));
    expect(body.indexOf("verifyWebhook(")).toBeGreaterThan(-1);
    expect(body.indexOf("verifyWebhook(")).toBeLessThan(body.indexOf("provider.parse("));
    const ingest = service.slice(service.indexOf("async ingest("));
    expect(ingest.indexOf("verifiedParse(")).toBeLessThan(ingest.indexOf("repo.accept("));
  });

  it("gives every refusal the same error and never puts the body or a secret into a log call", () => {
    expect(service).toContain('new HttpError(401, "invalid_signature", "Invalid signature")');
    const logs = [...service.matchAll(/logger\?\.(?:warn|error)\(([^;]*)\);/g)].map((m) => m[1]!);
    expect(logs.length).toBeGreaterThan(0);
    for (const l of logs) expect(l, l).not.toMatch(/raw|body|secret|headers|payload/i);
  });

  it("makes no outside call and opens no second kind of transaction", () => {
    expect(service).not.toMatch(/fetch\(|https?:\/\/|axios|inShopTx|inUserTx/);
  });

  it("compares signatures in constant time and offers no sha1", () => {
    expect(signature).toContain("timingSafeEqual");
    expect(signature).not.toMatch(/\.equals\(|expected\.toString|given\.toString/);
    expect(signature).not.toMatch(/sha1/);
  });

  it("the real registry has no provider yet and the policies exist", () => {
    expect(webhookProviders.keys()).toEqual([]);
    expect(DEFAULT_POLICIES.webhook.limit).toBeGreaterThan(DEFAULT_POLICIES.ip.limit);
    expect(DEFAULT_POLICIES.webhookFailures.limit).toBeLessThan(DEFAULT_POLICIES.webhook.limit);
  });
});
