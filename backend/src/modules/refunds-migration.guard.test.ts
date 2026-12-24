import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  REFUND_MODES,
  REFUND_REASONS,
  REFUND_REQUESTERS,
  REFUND_STATUSES,
  REFUND_TRANSITIONS,
  RETURN_OUTCOMES,
  RETURN_STATUSES,
  RETURN_TRANSITIONS,
} from "@chatdukan/shared";

// Phase 111: text checks over migration 47 (refunds and returns). They fail when a trigger's move list differs from the code of phase 110, when a backend
// role gets a right it must not have, when a history becomes writable, when the AI could do more than open a request, or when the payment could be
// changed for a refund by any other way than the refund trigger.
const strip = (s: string): string => s.replace(/^\s*--.*$/gm, "");
const sql = strip(
  readFileSync(
    new URL("../../../supabase/migrations/20261210120000_refunds_returns.sql", import.meta.url),
    "utf8",
  ),
);
const fn = (name: string): string =>
  (sql.match(
    new RegExp(`create (?:or replace )?function private\\.${name}\\(\\)[\\s\\S]*?\\n\\$\\$;`),
  ) ?? [""])[0];
const refundsGuard = fn("refunds_guard");
const returnsGuard = fn("returns_guard");
const paymentsGuard = fn("payments_guard");
const words = (s: string): string[] => [...s.matchAll(/'([a-z_]+)'/g)].map((m) => m[1] as string);
const movesOf = (g: string): string =>
  (g.match(/v_moves constant text\[\] := array\[([\s\S]*?)\];/) ?? ["", ""])[1] ?? "";

describe("migration 47: refunds and returns", () => {
  it("the moves of the refund trigger are exactly the moves of shared/src/refunds/states.ts (pair, modes, actors), except the opening", () => {
    const fromSql = [
      ...movesOf(refundsGuard).matchAll(/'([a-z_]+>[a-z_]+)\|([a-z_,]+)\|([a-z_,]+)'/g),
    ].map(
      (m) =>
        `${m[1]}|${(m[2] ?? "").split(",").sort().join(",")}|${(m[3] ?? "").split(",").sort().join(",")}`,
    );
    const fromCode = REFUND_TRANSITIONS.filter((t) => t.from !== null).map(
      (t) => `${t.from}>${t.to}|${[...t.modes].sort().join(",")}|${[...t.actors].sort().join(",")}`,
    );
    expect(fromSql.length).toBe(7);
    expect(fromSql.sort()).toEqual(fromCode.sort());
  });
  it("the moves of the return trigger are exactly the moves of shared/src/returns/states.ts (pair, actors), except the opening", () => {
    const fromSql = [...movesOf(returnsGuard).matchAll(/'([a-z_]+>[a-z_]+)\|([a-z_,]+)'/g)].map(
      (m) => `${m[1]}|${(m[2] ?? "").split(",").sort().join(",")}`,
    );
    const fromCode = RETURN_TRANSITIONS.filter((t) => t.from !== null).map(
      (t) => `${t.from}>${t.to}|${[...t.actors].sort().join(",")}`,
    );
    expect(fromSql.length).toBe(5);
    expect(fromSql.sort()).toEqual(fromCode.sort());
  });
  it("every status, mode, requester, reason and outcome list of the migration is the list of the code", () => {
    const lists = (re: RegExp): string[][] => [...sql.matchAll(re)].map((m) => words(m[1] ?? ""));
    // refunds.status, refund_events.from_status, refund_events.to_status
    const refundStatus = lists(/in \(('requested', 'approved', 'rejected', 'processing'[^)]*)\)/g);
    expect(refundStatus).toHaveLength(3);
    for (const l of refundStatus) expect(l).toEqual([...REFUND_STATUSES]);
    // returns.status, return_events.from_status, return_events.to_status
    const returnStatus = lists(/in \(('requested', 'approved', 'rejected', 'received'[^)]*)\)/g);
    expect(returnStatus).toHaveLength(3);
    for (const l of returnStatus) expect(l).toEqual([...RETURN_STATUSES]);
    const modes = lists(/mode in \(([^)]*)\)/g);
    expect(modes).toEqual([[...REFUND_MODES]]);
    const requesters = lists(/requested_by_type in \(([^)]*)\)/g);
    expect(requesters).toHaveLength(2);
    for (const l of requesters) expect(l).toEqual([...REFUND_REQUESTERS]);
    const reasons = lists(/reason_code in \(([^)]*)\)/g);
    expect(reasons).toHaveLength(2);
    for (const l of reasons) expect(l).toEqual([...REFUND_REASONS]);
    expect(lists(/outcome in \(([^)]*)\)/g)).toEqual([[...RETURN_OUTCOMES]]);
  });
  it("only the system, a signed-in member or the AI opens a record, and the AI never changes one", () => {
    for (const g of [refundsGuard, returnsGuard]) {
      expect(g).toContain("if v_actor not in ('system', 'user', 'ai') then");
      expect(g).toContain("if v_actor not in ('system', 'user') then");
    }
    expect(refundsGuard).toContain("CD107");
    expect(returnsGuard).toContain("CD118");
    // no move of either table lists the AI as an actor
    expect(movesOf(refundsGuard)).not.toMatch(/\bai\b/);
    expect(movesOf(returnsGuard)).not.toMatch(/\bai\b/);
  });
  it("a request is opened in the name of its actor, and an AI request carries no person", () => {
    for (const g of [refundsGuard, returnsGuard]) {
      expect(g).toContain("if new.requested_by_type <> v_who then");
      expect(g).toContain("elsif new.requested_by is not null then");
    }
  });
  it("a merchant needs refunds.approve to decide, to complete and to open a return; opening a refund also accepts payments.review", () => {
    expect(refundsGuard).toContain("not ('refunds.approve' = any (v_perms))");
    expect(refundsGuard).toContain("not (v_perms && array['refunds.approve', 'payments.review'])");
    expect(returnsGuard.match(/not \('refunds\.approve' = any \(v_perms\)\)/g)).toHaveLength(2);
  });
  it("the sum rule is held by the database: the payment row is locked, the sum counts approved, processing and completed refunds, and it is checked at opening and at approval", () => {
    const facts = (sql.match(/create function private\.refund_payment_facts[\s\S]*?\n\$\$;/) ?? [
      "",
    ])[0];
    expect(facts).toContain("for update");
    expect(facts).toContain("r.status in ('approved', 'processing', 'completed')");
    expect(facts).toContain("security definer");
    expect(
      (
        refundsGuard.match(/v_pay\.committed_minor \+ new\.amount_minor > v_pay\.amount_minor/g) ??
        []
      ).length,
    ).toBe(2);
    expect(refundsGuard).toContain("v_pay.status not in ('confirmed', 'partially_refunded')");
  });
  it("a gateway refund needs a link payment and the provider's id; the provider id is set only with a provider refund", () => {
    expect(refundsGuard).toContain(
      "if new.mode = 'gateway' and v_pay.method_key <> 'gateway_link' then",
    );
    expect(refundsGuard).toContain("a provider refund is completed with the provider''s id");
    expect(sql).toContain(
      "constraint refunds_gateway_fields check (external_refund_id is null or mode = 'gateway')",
    );
  });
  it("the trigger writes the decision, never the caller; rejection and failure need a reason", () => {
    expect(refundsGuard).toContain("new.decided_by := v_user;");
    expect(refundsGuard).toContain("new.completed_at := now();");
    expect(refundsGuard).toContain("a rejection or a failure needs a reason");
    expect(returnsGuard).toContain("a rejection needs a reason");
    expect(sql).toContain(
      "constraint refunds_reason_for_end check (status not in ('rejected', 'failed') or status_reason is not null)",
    );
    expect(sql).toContain(
      "constraint refunds_decided_after_request check ((status = 'requested') = (decided_at is null))",
    );
  });
  it("the check order of the refund trigger: no change, actor, identity, finished, version, a move at all, the move, permission", () => {
    const marks = [
      "(to_jsonb(new) - 'updated_at') = (to_jsonb(old) - 'updated_at')",
      "CD107",
      "CD104",
      "CD105",
      "CD106",
      "a refund changes only with a move",
      "invalid transition",
      "CD109",
    ];
    const upd = refundsGuard.slice(refundsGuard.indexOf("(to_jsonb(new) - 'updated_at')"));
    const at = marks.map((m) => upd.indexOf(m));
    expect(at.every((i) => i > -1)).toBe(true);
    for (let i = 1; i < at.length; i += 1)
      expect(at[i], marks[i]).toBeGreaterThan(at[i - 1] as number);
  });
  it("a completed refund is added to the payment by a definer trigger, and only that trigger may do it", () => {
    const apply = (sql.match(
      /create function private\.refunds_apply_to_payment[\s\S]*?\n\$\$;/,
    ) ?? [""])[0];
    expect(apply).toContain("security definer");
    expect(apply).toContain("set search_path = ''");
    expect(apply).toContain("perform set_config('app.refund_apply', 'on', true);");
    expect(apply).toContain("perform set_config('app.refund_apply', 'off', true);");
    expect(apply).toContain(
      "when p.refunded_minor + new.amount_minor = p.amount_minor then 'refunded' else 'partially_refunded'",
    );
    expect(sql).toContain("create trigger refunds_apply_to_payment after update on public.refunds");
  });
  it("the payment trigger is replaced with the flag, the trigger depth, the sum check and no other change of the refund rule", () => {
    expect(paymentsGuard).toContain("create or replace function private.payments_guard()");
    expect(paymentsGuard).toContain(
      "current_setting('app.refund_apply', true), '') = 'on' and pg_trigger_depth() > 1",
    );
    expect(paymentsGuard).toContain(
      "if new.refunded_minor <> old.refunded_minor and not v_apply then",
    );
    expect(paymentsGuard).toContain("r.status = 'completed'");
    expect(paymentsGuard).toContain(
      "if (new.status in ('partially_refunded', 'refunded')) <> v_apply then",
    );
    // the rest of migration 46's rules are still there
    for (const keep of [
      "CD091",
      "CD093",
      "CD094",
      "CD095",
      "CD096",
      "CD097",
      "CD098",
      "CD099",
      "CD101",
      "'payments.review' = any (v_perms)",
      "if new.verification_level not in ('none', 'screenshot_checked') then",
      "a link payment is confirmed by the system after its own read of the provider",
    ])
      expect(paymentsGuard, keep).toContain(keep);
    const old = strip(
      readFileSync(
        new URL("../../../supabase/migrations/20261206120000_payments.sql", import.meta.url),
        "utf8",
      ),
    );
    const oldGuard = (old.match(/create function private\.payments_guard\(\)[\s\S]*?\n\$\$;/) ?? [
      "",
    ])[0];
    const norm = (s: string) =>
      s
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.length > 0);
    const oldLines = new Set(norm(oldGuard));
    const added = norm(paymentsGuard).filter((l) => !oldLines.has(l));
    // everything new in the function is about the refund apply path (a handful of lines), not a quiet change elsewhere
    expect(added.length).toBeLessThan(30);
    for (const l of added)
      expect(l, l).toMatch(
        /refund|apply|v_who|create or replace|set_config|pg_trigger_depth|CD100|CD099|then|end if|raise|elsif|else|boolean|v_expected|\)/i,
      );
  });
  it("no backend role can delete a record or write a history; the decision, completion time, identity and amount have no update right", () => {
    expect(sql).not.toMatch(
      /grant [^;]*\bdelete\b[^;]* on public\.(refunds|returns|return_items)\b/i,
    );
    expect(sql).not.toMatch(
      /grant [^;]*on public\.(refund_events|return_events) to [^;]*\b(insert|update|delete)\b/i,
    );
    expect(sql).toMatch(
      /grant select on public\.refund_events, public\.return_events to app_api, app_worker;/,
    );
    expect(sql).toMatch(
      /revoke all on public\.returns, public\.return_items, public\.refunds, public\.refund_events, public\.return_events from public, anon, authenticated, app_api, app_worker, app_platform_ai;/,
    );
    const refundsUpd =
      (sql.match(/grant update \(([^)]*)\) on public\.refunds/) ?? ["", ""])[1] ?? "";
    expect(refundsUpd.split(",").map((c) => c.trim())).toEqual([
      "status",
      "status_reason",
      "external_refund_id",
      "version",
    ]);
    const returnsUpd =
      (sql.match(/grant update \(([^)]*)\) on public\.returns/) ?? ["", ""])[1] ?? "";
    expect(returnsUpd.split(",").map((c) => c.trim())).toEqual([
      "status",
      "status_reason",
      "outcome",
      "version",
    ]);
    expect(sql).not.toMatch(/grant update[^;]*on public\.return_items/i);
  });
  it("histories are written by security definer triggers and are append only; returned items cannot be changed", () => {
    for (const name of ["refunds_log", "returns_log"]) {
      const g = (sql.match(
        new RegExp(`create function private\\.${name}\\(\\)[\\s\\S]*?\\n\\$\\$;`),
      ) ?? [""])[0];
      expect(g, name).toContain("security definer");
      expect(g, name).toContain("set search_path = ''");
    }
    for (const t of ["refund_events", "return_events"]) {
      expect(sql).toContain(`create trigger ${t}_no_update before update on public.${t}`);
      expect(sql).toContain(`create trigger ${t}_no_truncate before truncate on public.${t}`);
    }
    expect(sql).toContain(
      "create trigger return_items_no_update before update on public.return_items",
    );
  });
  it("a refund proves that its return belongs to the same order, and a return can be opened only for a completed order", () => {
    expect(sql).toContain(
      "constraint refunds_return_fk foreign key (shop_id, return_id, order_id) references public.returns (shop_id, id, order_id)",
    );
    expect(returnsGuard).toContain(
      "private.return_order_status(new.shop_id, new.order_id) is distinct from 'completed'",
    );
    expect(sql).toContain(
      "create unique index returns_one_open_per_order on public.returns (shop_id, order_id) where status in ('requested', 'approved', 'received')",
    );
  });
  it("every new table has row security and shop pinned policies for both backend roles", () => {
    for (const t of ["returns", "return_items", "refunds", "refund_events", "return_events"]) {
      expect(sql, t).toContain(`alter table public.${t} enable row level security;`);
      expect(sql, t).toMatch(
        new RegExp(
          `create policy ${t}_api_read on public\\.${t} for select to app_api\\s+using \\(shop_id = private\\.current_shop_id\\(\\)`,
        ),
      );
      expect(sql, t).toMatch(
        new RegExp(
          `create policy ${t}_worker_read on public\\.${t} for select to app_worker using \\(shop_id = private\\.current_shop_id\\(\\)\\)`,
        ),
      );
    }
  });
});
