import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Plain text checks over the AI gateway (phase 24B). They fail when somebody weakens a rule without saying so. */
const dir = new URL("./", import.meta.url);
const modules = new URL("../../", import.meta.url);
const backendSrc = new URL("../../../", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
const text = (f: string) => readFileSync(new URL(f, dir), "utf8");

function walk(d: URL, out: string[] = []): string[] {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const u = new URL(e.name + (e.isDirectory() ? "/" : ""), d);
    if (e.isDirectory()) walk(u, out);
    else if (e.name.endsWith(".ts") && !e.name.endsWith(".test.ts")) out.push(u.pathname);
  }
  return out;
}

describe("AI gateway (phase 24B)", () => {
  it("only the gateway imports the provider layer: no other module under modules/ does", () => {
    const providerDir = new URL("provider/", new URL("../", import.meta.url)).pathname;
    const gatewayDir = dir.pathname;
    for (const p of walk(modules)) {
      if (p.startsWith(providerDir) || p.startsWith(gatewayDir)) continue;
      expect(readFileSync(p, "utf8"), p).not.toMatch(
        /from "[^"]*\/provider\/(index|openai|anthropic|gemini|registry|from-config|route-call|circuit-breaker|http|types)\.js"/,
      );
    }
  });

  it("outside modules/, only the worker may build the gateway (it imports the provider layer for the adapters)", () => {
    const importers = walk(backendSrc)
      .filter((p) => !p.startsWith(modules.pathname))
      .filter((p) => /from "[^"]*modules\/ai\/provider\//.test(readFileSync(p, "utf8")))
      .map((p) => p.slice(backendSrc.pathname.length));
    expect(importers).toEqual(["worker.ts"]);
  });

  it("the run row has no column for prompt, answer or provider text", () => {
    const migration = readFileSync(
      new URL("../../../../../supabase/migrations/20261120150000_ai_gateway.sql", import.meta.url),
      "utf8",
    );
    const runs = /create table public\.ai_runs \(([^;]*)\);/s.exec(migration)?.[1] ?? "";
    expect(runs.length).toBeGreaterThan(100);
    expect(runs).not.toMatch(
      /\b(prompt|answer|output_text|input_text|response|message|content|body)\b/i,
    );
    const ports = text("sql-ports.ts");
    const insert = /insert into public\.ai_runs \(([^)]*)\)/s.exec(ports)?.[1] ?? "";
    expect(insert).not.toMatch(/\b(system|user|prompt|answer|data|text)\b/i);
  });

  it("the gateway code never logs, never reads the environment and never talks to the database itself", () => {
    for (const f of ["gateway.ts", "cost.ts", "types.ts"]) {
      const t = text(f);
      expect(t, f).not.toMatch(/console\.|logger|pino|process\.env|\.query\(|db\/pool/);
    }
  });

  it("the gateway runs no database call inside the provider call (brief rule): ports are separate short transactions", () => {
    const t = text("gateway.ts");
    expect(t).not.toMatch(/inJobTx|inShopTx|inUserTx|inAgentTx/);
    const p = text("sql-ports.ts");
    expect(p).not.toMatch(/callWithFallback|extractStructured|describeImage/);
  });

  it("kill switch and budget fail closed in the code", () => {
    const g = text("gateway.ts");
    expect(g).toMatch(/let blocked = true;/);
    expect(g).toMatch(/catch \{ blocked = true; \}/);
    expect(g).toMatch(/budget = \{ allowed: false, currency: null \}/);
    expect(g.indexOf("isBlocked")).toBeLessThan(g.indexOf("ports.budget"));
    expect(g.indexOf("ports.budget")).toBeLessThan(g.indexOf("getRoute"));
    expect(g.indexOf("getPrice")).toBeLessThan(g.indexOf("callWithFallback("));
  });

  it("every migration function of the gateway has an empty search path and is granted to the worker only", () => {
    const migration = readFileSync(
      new URL("../../../../../supabase/migrations/20261120150000_ai_gateway.sql", import.meta.url),
      "utf8",
    );
    const fns = [...migration.matchAll(/create function (private\.\w+)\(/g)].map((m) => m[1]);
    expect(fns.sort()).toEqual([
      "private.ai_budget_check",
      "private.ai_get_price",
      "private.ai_get_route",
    ]);
    expect([...migration.matchAll(/set search_path = ''/g)]).toHaveLength(3);
    expect(migration).toMatch(/grant execute on function [^;]* to app_worker;/);
    expect(migration).not.toMatch(/grant execute on function [^;]* to [^;]*app_api/);
    expect(migration).not.toMatch(/grant (update|delete)[^;]*public\.ai_runs/);
  });

  it("no model name and no price is written in the code", () => {
    for (const f of files) expect(text(f), f).not.toMatch(/gpt-|claude-|gemini-\d|o\d-mini/i);
  });
});
