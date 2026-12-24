import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ORDER_STATUSES, ORDER_TRANSITION_PAIRS } from "@chatdukan/shared";

// Phase 99: text checks over migration 45 (orders). They fail when the trigger's move list differs from the code of phase 98, when a backend role gets
// a right it must not have, when the event history becomes writable, or when the erasure path can do more than blank two columns.
const strip = (s: string): string => s.replace(/^\s*--.*$/gm, "");
const sql = strip(
  readFileSync(
    new URL("../../../supabase/migrations/20261205160000_orders.sql", import.meta.url),
    "utf8",
  ),
);
const guardFn = (sql.match(/create function private\.orders_guard\(\)[\s\S]*?\n\$\$;/) ?? [""])[0];

describe("migration 45: orders", () => {
  it("the moves of the trigger are exactly the moves of shared/src/orders/states.ts, except the creation", () => {
    const body =
      (guardFn.match(/v_pairs constant text\[\] := array\[([\s\S]*?)\];/) ?? ["", ""])[1] ?? "";
    const sqlPairs = [...body.matchAll(/'([a-z_]+>[a-z_]+)'/g)].map((m) => m[1]);
    expect(sqlPairs.sort()).toEqual(
      ORDER_TRANSITION_PAIRS.filter((p) => !p.startsWith("-")).sort(),
    );
  });
  it("every status check list is the list of the code", () => {
    const lists = [...sql.matchAll(/in \(('draft'[^)]*)\)/g)].map((m) =>
      [...(m[1] ?? "").matchAll(/'([a-z_]+)'/g)].map((x) => x[1]),
    );
    expect(lists).toHaveLength(3);
    for (const l of lists) expect(l).toEqual([...ORDER_STATUSES]);
  });
  it("the trigger checks, in this order: erasure, link cut, no change, identity, finished, version, frozen figures, status", () => {
    const marks = [
      "app.privacy_request",
      "new.conversation_id is null and old.conversation_id is not null",
      "(to_jsonb(new) - 'updated_at') = (to_jsonb(old) - 'updated_at')",
      "CD083",
      "CD084",
      "CD085",
      "CD086",
      "CD087",
      "CD088",
      "CD089",
      "CD090",
    ];
    const at = marks.map((m) => guardFn.indexOf(m));
    expect(at.every((i) => i > -1)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
  it("the AI never changes a status; the approval is recorded by the trigger and needs orders.approve", () => {
    expect(guardFn).toContain("if v_actor = 'ai' then");
    expect(guardFn).toContain("'orders.approve' = any (v_perms)");
    expect(guardFn).toContain("new.approved_by := v_user;");
  });
  it("the erasure path may only blank the snapshot and the address, and nothing else", () => {
    expect(guardFn).toContain(
      "new.customer_snapshot <> '{}'::jsonb or new.shipping_address <> '{}'::jsonb",
    );
    expect(guardFn).toContain(
      "(to_jsonb(new) - 'customer_snapshot' - 'shipping_address') <> (to_jsonb(old) - 'customer_snapshot' - 'shipping_address')",
    );
  });
  it("no backend role can delete an order or write the history; approved_by and the number cannot be set by an update", () => {
    expect(sql).not.toMatch(/grant [^;]*\bdelete\b[^;]* on public\.orders\b/i);
    expect(sql).not.toMatch(
      /grant [^;]*on public\.order_events to [^;]*\b(insert|update|delete)\b/i,
    );
    expect(sql).toMatch(/grant select on public\.order_events to app_api, app_worker;/);
    const upd = (sql.match(/grant update \(([^)]*)\) on public\.orders/) ?? ["", ""])[1] ?? "";
    for (const forbidden of [
      "approved_by",
      "approved_at",
      "order_number",
      "id",
      "shop_id",
      "customer_id",
      "currency",
      "idempotency_key",
      "created_at",
      "updated_at",
      "placed_by_type",
    ]) {
      expect(
        upd.split(",").map((c) => c.trim()),
        forbidden,
      ).not.toContain(forbidden);
    }
    expect(sql).toMatch(
      /revoke all on public\.orders, public\.order_items, public\.order_events from public, anon, authenticated, app_api, app_worker, app_platform_ai;/,
    );
  });
  it("history is written by a security definer trigger and is append only", () => {
    const log = (sql.match(/create function private\.orders_log\(\)[\s\S]*?\n\$\$;/) ?? [""])[0];
    expect(log).toContain("security definer");
    expect(log).toContain("set search_path = ''");
    expect(sql).toContain(
      "create trigger order_events_no_update before update on public.order_events",
    );
  });
  it("items can change only while the order is a draft (row policies), and every table has row security on", () => {
    expect((sql.match(/o\.status = 'draft'/g) ?? []).length).toBe(4);
    for (const t of ["orders", "order_items", "order_events"])
      expect(sql).toContain(`alter table public.${t} enable row level security;`);
  });
  it("every table is pinned to the shop in every policy", () => {
    const policies = sql.split("create policy ").slice(1);
    expect(policies.length).toBe(12);
    for (const p of policies)
      expect(p, p.slice(0, 40)).toContain("shop_id = private.current_shop_id()");
  });
  it("the money rule, the number and the version are in the table", () => {
    expect(sql).toContain(
      "constraint orders_total_adds_up check (total_minor = subtotal_minor - discount_minor + delivery_fee_minor + tax_minor)",
    );
    expect(sql).toContain("constraint orders_number_key unique (shop_id, order_number)");
    expect(sql).toContain("constraint orders_idempotency_key unique (shop_id, idempotency_key)");
    expect(sql).toContain(
      "constraint order_items_line_total check (line_total_minor = unit_price_minor * quantity)",
    );
    expect(sql).toContain(
      "foreign key (shop_id, customer_id) references public.customers (shop_id, id)",
    );
  });
});
