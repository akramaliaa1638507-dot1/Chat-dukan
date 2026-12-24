import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PAYMENT_TRANSITIONS,
  PROOF_FLAGS,
  VERIFICATION_LEVELS,
} from "@chatdukan/shared";

// Phase 104: text checks over migration 46 (payments). They fail when the trigger's move list differs from the code of phase 103, when a backend role gets
// a right it must not have, when the event history becomes writable, or when a customer's proof could confirm a payment.
const strip = (s: string): string => s.replace(/^\s*--.*$/gm, "");
const sql = strip(
  readFileSync(
    new URL("../../../supabase/migrations/20261206120000_payments.sql", import.meta.url),
    "utf8",
  ),
);
const guardFn = (sql.match(/create function private\.payments_guard\(\)[\s\S]*?\n\$\$;/) ?? [
  "",
])[0];
const words = (s: string): string[] => [...s.matchAll(/'([a-z_]+)'/g)].map((m) => m[1] as string);

describe("migration 46: payments", () => {
  it("the moves of the trigger are exactly the moves of shared/src/payments/states.ts (pair, methods, actors), except the opening", () => {
    const body =
      (guardFn.match(/v_moves constant text\[\] := array\[([\s\S]*?)\];/) ?? ["", ""])[1] ?? "";
    const fromSql = [...body.matchAll(/'([a-z_]+>[a-z_]+)\|([a-z_,]+)\|([a-z_,]+)'/g)].map(
      (m) =>
        `${m[1]}|${(m[2] ?? "").split(",").sort().join(",")}|${(m[3] ?? "").split(",").sort().join(",")}`,
    );
    const fromCode = PAYMENT_TRANSITIONS.filter((t) => t.from !== null).map(
      (t) =>
        `${t.from}>${t.to}|${[...t.methods].sort().join(",")}|${[...t.actors].sort().join(",")}`,
    );
    expect(fromSql.length).toBe(14);
    expect(fromSql.sort()).toEqual(fromCode.sort());
  });
  it("the opening is allowed for the system and for a signed-in member, and for nobody else", () => {
    expect(guardFn).toContain("if v_actor not in ('system', 'user') then");
    expect(guardFn).toContain("CD091");
  });
  it("every status, level and method list in the migration is the list of the code", () => {
    const statusLists = [...sql.matchAll(/in \(('pending'[^)]*)\)/g)].map((m) => words(m[1] ?? ""));
    // payments.status, payment_events.from_status, payment_events.to_status
    expect(statusLists.filter((l) => l.length === PAYMENT_STATUSES.length)).toHaveLength(3);
    for (const l of statusLists.filter((x) => x.length === PAYMENT_STATUSES.length))
      expect(l).toEqual([...PAYMENT_STATUSES]);
    const levelLists = [...sql.matchAll(/in \(('none'[^)]*)\)/g)].map((m) => words(m[1] ?? ""));
    expect(levelLists.filter((l) => l.length === VERIFICATION_LEVELS.length)).toHaveLength(2);
    for (const l of levelLists.filter((x) => x.length === VERIFICATION_LEVELS.length))
      expect(l).toEqual([...VERIFICATION_LEVELS]);
    const methods =
      (sql.match(/method_key text not null check \(method_key in \(([^)]*)\)\)/) ?? ["", ""])[1] ??
      "";
    expect(words(methods)).toEqual([...PAYMENT_METHODS]);
  });
  it("the proof flags of the table check are the flags of the code", () => {
    const list = (sql.match(/proof_flags <@ '(\[[^']*\])'::jsonb/) ?? ["", "[]"])[1] ?? "[]";
    expect(JSON.parse(list)).toEqual([...PROOF_FLAGS]);
  });
  it("a payment is confirmed only with a proof level, and a customer's reference or screenshot never gives one", () => {
    expect(sql).toContain(
      "constraint payments_confirmed_needs_proof check (status not in ('confirmed', 'partially_refunded', 'refunded') or verification_level in ('provider_confirmed', 'merchant_confirmed'))",
    );
    expect(guardFn).toContain(
      "if new.verification_level not in ('none', 'screenshot_checked') then",
    );
    expect(guardFn).toContain(
      "when old.status = 'pending' and old.method_key = 'cod' then 'merchant_confirmed'",
    );
    expect(guardFn).toContain(
      "when old.status = 'awaiting_review' and v_who = 'merchant' then 'merchant_confirmed'",
    );
    expect(guardFn).toContain("else 'provider_confirmed' end;");
    expect(guardFn).toContain(
      "a link payment is confirmed by the system after its own read of the provider",
    );
  });
  it("the trigger checks, in this order: proof link cut, no change, actor, identity, finished, version, refunds, then the move (invalid, permission, level, reason)", () => {
    const marks = [
      "new.proof_media_id is null and old.proof_media_id is not null",
      "(to_jsonb(new) - 'updated_at') = (to_jsonb(old) - 'updated_at')",
      "CD096",
      "CD093",
      "CD094",
      "CD095",
      "CD100",
      "CD097",
      "CD098",
      "CD099",
      "CD101",
    ];
    const at = marks.map((m) => guardFn.indexOf(m));
    expect(at.every((i) => i > -1)).toBe(true);
    for (let i = 1; i < at.length; i += 1)
      expect(at[i], marks[i]).toBeGreaterThan(at[i - 1] as number);
  });
  it("the AI and an unknown actor never change a payment; a merchant needs payments.review (orders.cancel may cancel)", () => {
    expect(guardFn).toContain("if v_actor not in ('system', 'user') then");
    expect(guardFn).toContain(
      "'payments.review' = any (v_perms) or (new.status = 'cancelled' and 'orders.cancel' = any (v_perms))",
    );
    expect(guardFn).toContain(
      "new.confirmed_by := case when v_who = 'merchant' then v_user else null end;",
    );
  });
  it("refund moves are refused until the refunds table exists (phase 110)", () => {
    expect(guardFn).toContain("if new.status in ('partially_refunded', 'refunded') then");
    expect(guardFn).toContain("if new.refunded_minor <> old.refunded_minor then");
    const upd = (sql.match(/grant update \(([^)]*)\)\s+on public\.payments/) ?? ["", ""])[1] ?? "";
    expect(upd.split(",").map((c) => c.trim())).not.toContain("refunded_minor");
  });
  it("no backend role can delete a payment or write the history; identity, confirmation and refund columns cannot be set by an update", () => {
    expect(sql).not.toMatch(/grant [^;]*\bdelete\b[^;]* on public\.payments\b/i);
    expect(sql).not.toMatch(
      /grant [^;]*on public\.payment_events to [^;]*\b(insert|update|delete)\b/i,
    );
    expect(sql).toMatch(/grant select on public\.payment_events to app_api, app_worker;/);
    const upd = (sql.match(/grant update \(([^)]*)\)\s+on public\.payments/) ?? ["", ""])[1] ?? "";
    for (const forbidden of [
      "id",
      "shop_id",
      "order_id",
      "method_key",
      "provider_key",
      "integration_account_id",
      "amount_minor",
      "currency",
      "idempotency_key",
      "created_at",
      "updated_at",
      "confirmed_by",
      "confirmed_at",
      "refunded_minor",
    ]) {
      expect(
        upd.split(",").map((c) => c.trim()),
        forbidden,
      ).not.toContain(forbidden);
    }
    expect(sql).toMatch(
      /revoke all on public\.payments, public\.payment_events from public, anon, authenticated, app_api, app_worker, app_platform_ai;/,
    );
  });
  it("history is written by a security definer trigger and is append only", () => {
    const log = (sql.match(/create function private\.payments_log\(\)[\s\S]*?\n\$\$;/) ?? [""])[0];
    expect(log).toContain("security definer");
    expect(log).toContain("set search_path = ''");
    expect(sql).toContain(
      "create trigger payment_events_no_update before update on public.payment_events",
    );
    expect(sql).toContain(
      "create trigger payment_events_no_truncate before truncate on public.payment_events",
    );
  });
  it("the order lookup is a definer function pinned to the shop of the transaction and nothing else", () => {
    const fn = (sql.match(/create function private\.payment_order_facts[\s\S]*?\n\$\$;/) ?? [
      "",
    ])[0];
    expect(fn).toContain("security definer");
    expect(fn).toContain("set search_path = ''");
    expect(fn).toContain("p_shop is distinct from private.current_shop_id()");
    expect(fn).toContain("o.shop_id = p_shop and o.id = p_order");
  });
  it("both tables have row security on, and every policy is pinned to the shop", () => {
    for (const t of ["payments", "payment_events"])
      expect(sql).toContain(`alter table public.${t} enable row level security;`);
    const policies = sql.split("create policy ").slice(1);
    expect(policies.length).toBe(8);
    for (const p of policies)
      expect(p, p.slice(0, 40)).toContain("shop_id = private.current_shop_id()");
  });
  it("one live payment per order, the provider ids are unique per shop (never across shops), the claimed reference is a plain id", () => {
    expect(sql).toContain(
      "create unique index payments_one_live_per_order on public.payments (shop_id, order_id) where status in ('pending', 'awaiting_review', 'authorized', 'confirmed', 'partially_refunded');",
    );
    expect(sql).toContain(
      "constraint payments_external_key unique (shop_id, provider_key, external_payment_id)",
    );
    expect(sql).toContain("constraint payments_idempotency_key unique (shop_id, idempotency_key)");
    expect(sql).not.toMatch(/unique \(provider_key, external_payment_id\)/);
    expect(sql).toContain("reference_claimed ~ '^[A-Za-z0-9._-]{4,64}$'");
    expect(sql).toContain("foreign key (shop_id, order_id) references public.orders (shop_id, id)");
    expect(sql).toContain(
      "foreign key (shop_id, proof_media_id) references public.message_media (shop_id, id) on delete set null (proof_media_id)",
    );
  });
});
