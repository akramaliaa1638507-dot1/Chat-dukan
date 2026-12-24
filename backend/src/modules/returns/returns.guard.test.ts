import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 113: text checks over the return service and migration 48.
const strip = (s: string): string => s.replace(/^\s*(\/\/|\*|\/\*\*|--).*$/gm, "");
const service = strip(readFileSync(new URL("./service.ts", import.meta.url), "utf8"));
const repo = strip(readFileSync(new URL("./repo.ts", import.meta.url), "utf8"));
const migration = strip(
  readFileSync(
    new URL("../../../../supabase/migrations/20261211120000_return_window.sql", import.meta.url),
    "utf8",
  ),
);
const method = (name: string): string => {
  const start = service.indexOf(`    ${name}: (`);
  expect(start, name).toBeGreaterThan(-1);
  const next = service.slice(start + 10).search(/\n {4}[a-zA-Z]+: \(/);
  return service.slice(start, next === -1 ? undefined : start + 10 + next);
};

describe("return service guard", () => {
  it("only `open` takes an actor that may be the AI", () => {
    expect(service).toContain(
      'export type ReturnActorRef = { kind: "merchant"; userId: string } | { kind: "system" } | { kind: "ai"; agentId: string; runId: string };',
    );
    expect(service).toContain(
      'export type ReturnDecider = { kind: "merchant"; userId: string } | { kind: "system" };',
    );
    expect(service).toMatch(/open\(by: ReturnActorRef,/);
    expect(service).toMatch(/close\(by: ReturnDecider,/);
    for (const m of ["approve", "reject", "receive"])
      expect(service, m).toMatch(new RegExp(`${m}\\(userId: string,`));
    for (const m of ["approve", "reject", "receive", "close", "closeStale"])
      expect(method(m), m).not.toMatch(/\bai\b|"ai"|inAgentTx/);
  });
  it("every move asks the rules of phase 110 first", () => {
    for (const m of ["open", "approve", "reject", "receive", "close"])
      expect(method(m), m).toContain("checkReturnTransition(");
    expect(method("closeStale")).toContain("checkReturnTransition(");
    expect(method("open")).toContain("returnWindowOpen(");
  });
  it("closing a return moves no money and no stock: the service touches no payments, refunds, inventory or stock table", () => {
    for (const t of ["payments", "refunds", "inventory_levels", "inventory_movements", "orders"]) {
      expect(repo, t).not.toMatch(
        new RegExp(`(insert into|update|delete from) public\\.${t}\\b`, "i"),
      );
    }
    expect(service).not.toMatch(/refunds|inventory/i);
  });
  it("every statement of the repo names the shop, and a write names the version and the status it expects", () => {
    const sql = (repo.match(/`[^`]*`|"select [^"]*"|"insert [^"]*"/g) ?? []).filter((x) =>
      /(select|insert|update) /i.test(x),
    );
    expect(sql.length).toBeGreaterThan(10);
    for (const st of sql) if (!/insert into/i.test(st)) expect(st, st).toMatch(/shop_id = \$1/);
    expect(repo.match(/update public\.returns set[\s\S]*?returning/)?.[0]).toMatch(
      /version = \$3 and status = \$4/,
    );
  });
  it("the service writes an audit row for every change and takes only the three tx kinds", () => {
    for (const a of [
      "return.open",
      "return.approve",
      "return.reject",
      "return.receive",
      "return.close",
    ])
      expect(service).toContain(`"${a}"`);
    for (const k of ["inShopTx", "inJobTx", "inAgentTx"]) expect(service).toContain(`tx.${k}(`);
    expect(service).not.toContain("inUserTx");
  });
  it("migration 48 adds the window column, 0 to 90 days, default 7, changeable by the human path only", () => {
    expect(migration).toContain(
      "add column return_window_days smallint not null default 7 check (return_window_days between 0 and 90)",
    );
    expect(migration).toContain(
      "grant update (return_window_days) on public.shop_settings to app_api;",
    );
    expect(migration).not.toMatch(/app_worker/);
    expect(service).toContain("export const DEFAULT_RETURN_WINDOW_DAYS = 7;");
  });
});
