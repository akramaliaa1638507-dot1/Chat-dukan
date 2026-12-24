import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Phase 170 (old 40 part 1): text checks over migration 65 (courier booking tables). They fail when a table loses row security or gets a write right for the API role,
// when the attempt state machine in SQL drifts from the rules code (`logistics/recovery.ts`), when the one-live-job or one-open-attempt guarantee goes, or when a table is
// missing from the isolation registry, the privacy map or the SQL isolation suite.
const root = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const read = (p: string): string => readFileSync(resolve(root, p), "utf8");
const sql = read("supabase/migrations/20261228120000_courier_booking.sql").replace(/^--.*$/gm, "");
const TABLES = ["delivery_jobs", "booking_attempts", "tracking_events"] as const;

describe("migration 65: courier booking", () => {
  it("three tenant tables, each with a tenant foreign key, row security and no right left for public roles", () => {
    for (const t of TABLES) {
      expect(sql, t).toContain(`create table public.${t} (`);
      expect(sql, t).toContain(`alter table public.${t} enable row level security;`);
    }
    expect(sql).toContain(
      "revoke all on public.delivery_jobs, public.booking_attempts, public.tracking_events from public, anon, authenticated, app_api, app_worker, app_platform_ai;",
    );
    expect(
      (sql.match(/foreign key \(shop_id, (delivery_id|job_id)\) references/g) ?? []).length,
    ).toBe(3);
  });
  it("the API role can only read; only the worker can insert or update, and only named columns", () => {
    expect(sql).toContain(
      "grant select on public.delivery_jobs, public.booking_attempts, public.tracking_events to app_api, app_worker;",
    );
    expect(sql).toContain(
      "grant insert on public.delivery_jobs, public.booking_attempts, public.tracking_events to app_worker;",
    );
    expect(sql).toContain(
      "grant update (status, hold_reason, booking_ref, tracking_number, attempts_made) on public.delivery_jobs to app_worker;",
    );
    expect(sql).toContain(
      "grant update (status, provider_booking_id, error_code, note) on public.booking_attempts to app_worker;",
    );
    expect(sql).not.toMatch(/grant (insert|update|delete)[^;]*to[^;]*app_api/);
    expect(sql).not.toMatch(
      /create policy \w+ on public\.\w+ for (insert|update|delete) to app_api/,
    );
    expect(sql).not.toMatch(/grant (all|delete)\b/);
  });
  it("every write goes through the system only guard", () => {
    expect(sql).toContain("if private.current_actor_type() <> 'system' then");
    expect((sql.match(/perform private\.courier_booking_system_only\(\);/g) ?? []).length).toBe(3);
  });
  it("one live job per delivery, one open attempt per job, one provider booking id per courier, one event per courier event id", () => {
    expect(sql).toContain(
      "create unique index delivery_jobs_one_live_per_delivery on public.delivery_jobs (shop_id, delivery_id) where status in ('queued', 'booking', 'booked', 'held');",
    );
    expect(sql).toContain(
      "create unique index booking_attempts_one_open_per_job on public.booking_attempts (shop_id, job_id) where status in ('pending', 'sent', 'uncertain');",
    );
    expect(sql).toContain(
      "create unique index delivery_jobs_booking_ref_key on public.delivery_jobs (shop_id, courier_key, booking_ref) where booking_ref is not null;",
    );
    expect(sql).toContain(
      "constraint tracking_events_once_key unique (shop_id, courier_key, provider_event_id)",
    );
    expect(sql).toContain(
      "constraint booking_attempts_reference_key unique (shop_id, courier_key, our_reference)",
    );
  });
  it("the attempt moves in SQL are exactly the moves of logistics/recovery.ts", () => {
    const code = read("backend/src/logistics/recovery.ts");
    const block = /const ATTEMPT_NEXT[^=]*=\s*\{([\s\S]*?)\};/.exec(code)?.[1] ?? "";
    const fromCode = Object.fromEntries(
      [...block.matchAll(/(\w+):\s*\[([^\]]*)\]/g)].map((m) => [
        m[1]!,
        [...m[2]!.matchAll(/"(\w+)"/g)]
          .map((x) => x[1]!)
          .sort()
          .join(","),
      ]),
    );
    const fromSql: Record<string, string> = {};
    const attempts = sql.slice(
      sql.indexOf("create function private.booking_attempts_guard()"),
      sql.indexOf("create trigger booking_attempts_guard"),
    );
    for (const m of attempts.matchAll(/when '(\w+)' then new\.status in \(([^)]*)\)/g))
      fromSql[m[1]!] = [...m[2]!.matchAll(/'(\w+)'/g)]
        .map((x) => x[1]!)
        .sort()
        .join(",");
    for (const [from, to] of Object.entries(fromCode)) {
      if (to === "") expect(fromSql[from], `${from} is final`).toBeUndefined();
      else expect(fromSql[from], from).toBe(to);
    }
    expect(Object.keys(fromSql).sort()).toEqual(
      Object.keys(fromCode)
        .filter((k) => fromCode[k] !== "")
        .sort(),
    );
  });
  it("job moves: queued, booking, booked, held, failed, cancelled; failed and cancelled are final", () => {
    const jobs = sql.slice(
      sql.indexOf("create function private.delivery_jobs_guard()"),
      sql.indexOf("create trigger delivery_jobs_guard"),
    );
    const moves = Object.fromEntries(
      [...jobs.matchAll(/when '(\w+)' then new\.status in \(([^)]*)\)/g)].map((m) => [
        m[1]!,
        [...m[2]!.matchAll(/'(\w+)'/g)].map((x) => x[1]!).join(","),
      ]),
    );
    expect(moves).toEqual({
      queued: "booking,held,cancelled",
      booking: "booked,held,failed,queued",
      booked: "cancelled,failed",
      held: "queued,failed,cancelled",
    });
  });
  it("tracking events are append only (insert by the system only; update, delete and truncate refused) and the events table has no write right for the API", () => {
    expect(sql).toContain(
      "raise exception 'tracking events are append only' using errcode = 'CD160';",
    );
    expect(sql).toContain(
      "create trigger tracking_events_no_update before update on public.tracking_events",
    );
    expect(sql).toContain(
      "create trigger tracking_events_no_truncate before truncate on public.tracking_events",
    );
    expect(sql).not.toMatch(/grant update[^;]*public\.tracking_events/);
  });
  it("stores no name, address, phone or message text", () => {
    expect(sql).not.toMatch(/\b(address|phone|customer_name|display_name|recipient|email)\b/i);
  });
  it("the tables are in the isolation registry, the privacy map, the SQL isolation suite and run-all", () => {
    const registry = read("backend/src/isolation/registry.ts");
    const map = read("backend/src/modules/privacy/data-map.ts");
    const suite = read("supabase/tests/isolation_suite.sql");
    for (const t of TABLES) {
      expect(registry, t).toContain(`{ name: "public.${t}", kind: "tenant", clientRead: false }`);
      expect(map, t).toContain(`table: "public.${t}"`);
      expect(suite, t).toContain(`('public.${t}', 'tenant', false)`);
    }
    expect(read("supabase/tests/run-all.sh")).toContain("courier_booking.sql");
  });
});
