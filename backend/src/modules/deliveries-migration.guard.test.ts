import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DELIVERY_FAILURE_REASONS,
  DELIVERY_METHODS,
  DELIVERY_STATUSES,
  DELIVERY_TRANSITIONS,
} from "@chatdukan/shared";

// Phase 116: text checks over migration 49 (deliveries). They fail when the trigger's move list differs from the code of phase 115, when a backend role gets a
// right it must not have, when the history becomes writable, when the AI could change a delivery, or when cash could skip its rules.
const strip = (s: string): string => s.replace(/^\s*--.*$/gm, "");
const sql = strip(
  readFileSync(
    new URL("../../../supabase/migrations/20261212120000_deliveries.sql", import.meta.url),
    "utf8",
  ),
);
const guard = (sql.match(/create function private\.deliveries_guard\(\)[\s\S]*?\n\$\$;/) ?? [
  "",
])[0];
const words = (s: string): string[] => [...s.matchAll(/'([a-z_]+)'/g)].map((m) => m[1] as string);

describe("migration 49: deliveries", () => {
  it("the moves of the trigger are exactly the moves of shared/src/deliveries/states.ts (pair, methods, actors), except the opening", () => {
    const body =
      (guard.match(/v_moves constant text\[\] := array\[([\s\S]*?)\];/) ?? ["", ""])[1] ?? "";
    const fromSql = [...body.matchAll(/'([a-z_]+>[a-z_]+)\|([a-z_,]+)\|([a-z_,]+)'/g)].map(
      (m) =>
        `${m[1]}|${(m[2] ?? "").split(",").sort().join(",")}|${(m[3] ?? "").split(",").sort().join(",")}`,
    );
    const fromCode = DELIVERY_TRANSITIONS.filter((t) => t.from !== null).map(
      (t) =>
        `${t.from}>${t.to}|${[...t.methods].sort().join(",")}|${[...t.actors].sort().join(",")}`,
    );
    expect(fromSql.length).toBe(28);
    expect(fromSql.sort()).toEqual(fromCode.sort());
  });
  it("the status, method and failure reason lists of the migration are the lists of the code", () => {
    const lists = (re: RegExp): string[][] => [...sql.matchAll(re)].map((m) => words(m[1] ?? ""));
    const status = lists(/in \(('requested', 'assigned', 'picked_up'[^)]*)\)/g).filter(
      (l) => l.length === 8,
    );
    expect(status).toHaveLength(3);
    for (const l of status) expect(l).toEqual([...DELIVERY_STATUSES]);
    expect(lists(/method in \(([^)]*)\)/g)).toEqual([[...DELIVERY_METHODS]]);
    expect(lists(/failure_reason_code in \(([^)]*)\)/g)).toEqual([[...DELIVERY_FAILURE_REASONS]]);
  });
  it("one active delivery per order; a failed delivery no longer blocks", () => {
    expect(sql).toContain(
      "create unique index deliveries_one_active_per_order on public.deliveries (shop_id, order_id) where status in ('requested', 'assigned', 'picked_up', 'in_transit');",
    );
  });
  it("the AI and an unknown actor change nothing; only the system or a member opens", () => {
    expect(guard).toContain("if v_actor not in ('system', 'user') then");
    expect(guard).toContain("CD125");
    expect(guard).not.toMatch(/'ai'/);
  });
  it("the actor comes from the member's permissions; a rider moves only his own delivery; only a member with delivery.assign opens", () => {
    expect(guard).toContain(
      "when 'delivery.assign' = any (v_perms) then 'merchant' when 'delivery.update' = any (v_perms) then 'rider'",
    );
    expect(guard).toContain(
      "if v_who = 'rider' and old.assignee_user_id is distinct from v_user then",
    );
    expect(guard).toContain("if v_perms is null or not ('delivery.assign' = any (v_perms)) then");
  });
  it("the rider is chosen at the assignment and must be an active member with the rider role", () => {
    expect(guard).toContain("not private.is_active_rider(new.shop_id, new.assignee_user_id)");
    const fn = (sql.match(/create function private\.is_active_rider[\s\S]*?\n\$\$;/) ?? [""])[0];
    expect(fn).toContain("security definer");
    expect(fn).toContain("r.key = 'rider'");
    expect(fn).toContain("m.status = 'active'");
  });
  it("cash comes first: the check constraint, the trigger and the one time record", () => {
    expect(sql).toContain(
      "constraint deliveries_cash_first check (status <> 'delivered' or cod_amount_minor is null or cod_collected_minor is not null)",
    );
    expect(guard).toContain(
      "cash comes first: record the collected cash before the delivery is delivered",
    );
    expect(guard).toContain(
      "old.cod_collected_minor is null and new.cod_collected_minor is not null and old.status = 'in_transit'",
    );
    expect(guard).toContain("new.cod_collected_at := now();");
    expect(sql).toContain(
      "constraint deliveries_settled check (cod_settled_at is null or (status = 'delivered' and cod_collected_minor > 0))",
    );
  });
  it("the cash due is the order's cash on delivery payment, fixed at the opening", () => {
    expect(guard).toContain("if new.cod_amount_minor is distinct from v_order.cod_due_minor then");
    expect(guard).toContain("or new.cod_amount_minor is distinct from old.cod_amount_minor");
    const f = (sql.match(/create function private\.delivery_order_facts[\s\S]*?\n\$\$;/) ?? [
      "",
    ])[0];
    expect(f).toContain("security definer");
    expect(f).toContain("p.method_key = 'cod'");
  });
  it("the settlement is the merchant's, once, and the trigger writes the time", () => {
    expect(guard).toContain(
      "if v_who <> 'merchant' or old.cod_collected_minor is null or old.cod_collected_minor <= 0 then",
    );
    expect(guard).toContain("new.cod_settled_at := now();");
  });
  it("a failure needs a reason code and counts an attempt; a cancellation needs a reason", () => {
    expect(guard).toContain("new.attempts := old.attempts + 1;");
    expect(sql).toContain(
      "constraint deliveries_failure_reason check (status <> 'failed' or failure_reason_code is not null)",
    );
    expect(sql).toContain(
      "constraint deliveries_cancel_reason check (status <> 'cancelled' or status_reason is not null)",
    );
  });
  it("the check order of the update: no change, actor, identity, settlement, finished, version, not a move, the move", () => {
    const marks = [
      "(to_jsonb(new) - 'updated_at')",
      "CD125",
      "CD126",
      "v_settle := true;",
      "CD127",
      "CD128",
      "a delivery changes only with a move",
      "invalid transition",
    ];
    const upd = guard.slice(guard.indexOf("(to_jsonb(new) - 'updated_at')"));
    const at = marks.map((m) => upd.indexOf(m));
    expect(at.every((i) => i > -1)).toBe(true);
    for (let i = 1; i < at.length; i += 1)
      expect(at[i], marks[i]).toBeGreaterThan(at[i - 1] as number);
  });
  it("no backend role can delete a delivery or write the history; identity, cash amount, attempts and times have no update right", () => {
    expect(sql).not.toMatch(/grant [^;]*\bdelete\b[^;]* on public\.deliveries\b/i);
    expect(sql).not.toMatch(
      /grant [^;]*on public\.delivery_events to [^;]*\b(insert|update|delete)\b/i,
    );
    expect(sql).toMatch(/grant select on public\.delivery_events to app_api, app_worker;/);
    expect(sql).toMatch(
      /revoke all on public\.deliveries, public\.delivery_events from public, anon, authenticated, app_api, app_worker, app_platform_ai;/,
    );
    const upd = (sql.match(/grant update \(([^)]*)\) on public\.deliveries/) ?? ["", ""])[1] ?? "";
    expect(upd.split(",").map((c) => c.trim())).toEqual([
      "status",
      "assignee_user_id",
      "cod_collected_minor",
      "cod_settled_at",
      "failure_reason_code",
      "status_reason",
      "tracking_number",
      "external_shipment_id",
      "version",
    ]);
  });
  it("the history is written by a security definer trigger and is append only", () => {
    const g = (sql.match(/create function private\.deliveries_log\(\)[\s\S]*?\n\$\$;/) ?? [""])[0];
    expect(g).toContain("security definer");
    expect(g).toContain("set search_path = ''");
    expect(sql).toContain(
      "create trigger delivery_events_no_update before update on public.delivery_events",
    );
    expect(sql).toContain(
      "create trigger delivery_events_no_truncate before truncate on public.delivery_events",
    );
  });
  it("row security: a rider reads and changes only deliveries assigned to him; a member with delivery.assign all of the shop; both pinned to the shop", () => {
    expect(sql).toContain("alter table public.deliveries enable row level security;");
    expect(sql).toContain("alter table public.delivery_events enable row level security;");
    expect(sql).toMatch(
      /create policy deliveries_api_read on public\.deliveries for select to app_api\s+using \(shop_id = private\.current_shop_id\(\)/,
    );
    expect(sql).toContain("assignee_user_id = private.current_user_id()");
    expect(sql).toMatch(
      /create policy deliveries_worker_read on public\.deliveries for select to app_worker using \(shop_id = private\.current_shop_id\(\)\)/,
    );
    expect(sql).toMatch(
      /create policy delivery_events_worker_read on public\.delivery_events for select to app_worker using \(shop_id = private\.current_shop_id\(\)\)/,
    );
  });
  it("an order is needed: opened for a confirmed order only", () => {
    expect(guard).toContain("v_order.status not in ('confirmed', 'fulfilling')");
    expect(sql).toContain(
      "constraint deliveries_order_fk foreign key (shop_id, order_id) references public.orders (shop_id, id)",
    );
  });
});
