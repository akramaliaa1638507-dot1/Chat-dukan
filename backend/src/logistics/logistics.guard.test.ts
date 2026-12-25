import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COURIER_CAPABILITIES } from "../couriers/adapter.js";
import { ROUTES, TABLES } from "../isolation/registry.js";

// Static guards for migration 11. Not run under the current testing policy.
const sql = readFileSync(new URL("../../../supabase/migrations/20261107120000_logistics_foundation.sql", import.meta.url), "utf8");
const created = [...sql.matchAll(/create table public\.(\w+)/g)].map((m) => m[1] as string);
const REFERENCE = ["courier_provider_settings", "courier_serviceability", "courier_rate_cards"];
const TENANT = ["shop_courier_rates", "shop_courier_settings", "shop_courier_reliability", "shop_delivery_policies", "delivery_quotes", "courier_selections"];

describe("migration 11 creates the provider side only", () => {
  it("creates exactly the nine tables", () => {
    expect([...created].sort()).toEqual([...REFERENCE, ...TENANT].sort());
  });
  it("does not create anything that needs orders: those come after the orders migration (phases 34, 35, 39)", () => {
    for (const later of ["delivery_jobs", "booking_attempts", "tracking_events", "delivery_status_history", "courier_webhook_events", "retry_records"]) {
      expect(created, later).not.toContain(later);
      expect(sql).not.toMatch(new RegExp(`references\\s+public\\.${later}`));
    }
  });
  it("holds no street, name, phone or email column (quotes carry coarse place data only)", () => {
    for (const bad of ["street", "address_line", "address", "phone", "full_name", "email", "contact_name"]) {
      expect(sql.toLowerCase(), bad).not.toMatch(new RegExp(`^\\s+${bad}\\s`, "m"));
    }
  });
  it("never holds a secret: credentials stay in private.integration_credentials", () => {
    for (const bad of ["api_key", "secret", "password", "token"]) expect(sql.toLowerCase(), bad).not.toMatch(new RegExp(`^\\s+${bad}\\w*\\s`, "m"));
    expect(sql).toContain("references public.integration_accounts (shop_id, id)");
  });
});

describe("tenant isolation and grants", () => {
  it("every table has row level security on and is classified in the registry", () => {
    const by = new Map(TABLES.map((t) => [t.name, t.kind]));
    for (const t of created) expect(sql, t).toContain(`alter table public.${t} enable row level security`);
    for (const t of REFERENCE) expect(by.get(`public.${t}`), t).toBe("reference");
    for (const t of TENANT) expect(by.get(`public.${t}`), t).toBe("tenant");
  });
  it("tenant tables are scoped by the current shop", () => {
    for (const t of TENANT) expect(sql, t).toMatch(new RegExp(`create policy ${t}_backend_all on public\\.${t}[\\s\\S]*?shop_id = private\\.current_shop_id\\(\\)`));
  });
  it("selection records are append only, and nothing is ever deleted by a backend role", () => {
    expect(sql).not.toMatch(/grant[^;]*\bupdate\b[^;]*public\.courier_selections/i);
    for (const t of created) expect(sql, t).not.toMatch(new RegExp(`grant[^;]*\\bdelete\\b[^;]*public\\.${t}`, "i"));
  });
  it("only a person may change settings, rates and policy; the job role may only record check results", () => {
    for (const t of ["shop_courier_rates", "shop_delivery_policies"]) expect(sql, t).toMatch(new RegExp(`create trigger ${t}_human_only before insert or update on public\\.${t}`));
    expect(sql).toMatch(/create trigger shop_courier_settings_human_only before insert or update of enabled, priority, integration_account_id, config/);
    expect(sql).toContain("grant update (connection_status, last_checked_at, last_error_code) on public.shop_courier_settings to app_worker");
  });
  it("a courier can only be switched on when it was released with an adapter", () => {
    expect(sql).toContain("c.status = 'available'");
    expect(sql).toContain("shop_courier_settings_enableable");
  });
  it("one valid quote per request and provider, and a used quote must name its job", () => {
    expect(sql).toContain("create unique index delivery_quotes_one_valid");
    expect(sql).toContain("(status = 'used') = (used_by_job_id is not null)");
  });
  it("the policy weights always add up to 100", () => {
    expect(sql).toContain("weight_price + weight_eta + weight_reliability = 100");
  });
});

describe("contract and routes", () => {
  it("the adapter contract can settle an uncertain booking", () => {
    expect(COURIER_CAPABILITIES).toContain("booking_lookup");
    expect(COURIER_CAPABILITIES).toContain("idempotent_booking");
  });
  it("the courier routes are exactly these, each with its permission (phases 174 and 178)", () => {
    const found = ROUTES.filter((r) => r.mount.endsWith("/courier")).map((r) => `${r.method} ${r.path} ${"permission" in r ? r.permission : ""}`);
    expect(found.sort()).toEqual(
      [
        "GET /exceptions delivery.assign",
        "GET /jobs delivery.assign",
        "POST /jobs delivery.assign",
        "POST /jobs/:jobId/retry delivery.assign",
        "POST /jobs/:jobId/cancel delivery.assign",
        "POST /jobs/:jobId/cash delivery.assign",
        "GET /settings integrations.manage",
        "PUT /settings/:courierKey integrations.manage",
        "GET /policy integrations.manage",
        "PUT /policy integrations.manage",
      ].sort(),
    );
  });
  it("the logistics agent routes are exactly these, each with its permission (phase 180)", () => {
    const found = ROUTES.filter((r) => r.mount.endsWith("/ai/logistics")).map((r) => `${r.method} ${r.path} ${"permission" in r ? r.permission : ""}`);
    expect(found.sort()).toEqual(["GET /agent ai.manage", "GET /exceptions/:exceptionId/advice delivery.assign", "POST /exceptions/:exceptionId/advice delivery.assign", "PUT /agent ai.manage"]);
  });
});
