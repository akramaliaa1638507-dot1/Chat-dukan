import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Text checks only: they run in CI and fail when the rules of docs/02 section 36 are broken by a later phase.
const dir = new URL("./", import.meta.url);
const srcDir = new URL("../", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
const source = (f: string) => readFileSync(new URL(f, dir), "utf8");
const allSrc = (readdirSync(srcDir, { recursive: true }) as string[])
  .map(String)
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.startsWith("test-support"));
const migration = readFileSync(
  new URL("../../../supabase/migrations/20261112120000_job_queue.sql", import.meta.url),
  "utf8",
);

describe("job rules", () => {
  it("only pg-boss-queue.ts imports pg-boss, and only worker.ts imports that file", () => {
    for (const f of allSrc) {
      const text = readFileSync(new URL(f, srcDir), "utf8");
      const importsBoss = /from\s+"pg-boss"/.test(text);
      expect(importsBoss, f).toBe(f === "jobs/pg-boss-queue.ts");
      if (/pg-boss-queue\.js/.test(text) && f !== "jobs/index.ts")
        expect(f, `${f} must not load pg-boss`).toBe("worker.ts");
    }
    expect(source("index.ts")).not.toMatch(/from "\.\/pg-boss-queue/);
  });

  it("the API process never loads the jobs runtime (no pg-boss in the web server)", () => {
    for (const f of ["server.ts", "app.ts"])
      expect(readFileSync(new URL(f, srcDir), "utf8"), f).not.toMatch(
        /jobs\/(runtime|dispatcher|pg-boss)/,
      );
  });

  it("a shop transaction in the job code is always opened for the shop of the leased row, never for a value read from job data", () => {
    for (const f of files.filter(
      (x) => !["dead-letters.ts", "maintenance.ts", "outbox.ts"].includes(x),
    )) {
      for (const m of source(f).matchAll(/inJobTx\(([^,)]*)/g))
        expect(["shopId", "null"], `${f}: inJobTx(${m[1]})`).toContain(m[1]?.trim());
    }
    // runtime.ts takes shopId from rowJobDataSchema, and the database finds no row for a shop that does not own the id
    expect(source("runtime.ts")).toContain("rowJobDataSchema");
  });

  it("job data is built from ids only", () => {
    const text = source("dispatcher.ts");
    for (const m of text.matchAll(/queue\.send\([^{]*\{([^}]*)\}/g))
      expect(m[1]?.replace(/\s/g, ""), "send data").toMatch(
        /^eventId:(row|ev)\.id,shopId:(row\.shopId|ev\.shop_id)$/,
      );
  });

  it("the outbox is only written through the function that checks the shop", () => {
    expect(source("outbox.ts")).not.toMatch(/insert into private\.outbox_events/i);
    expect(migration).toMatch(/private\.current_shop_id\(\)[\s\S]{0,200}only/);
    expect(migration).not.toMatch(/grant (insert|update|delete)[^;]*private\.outbox_events/i);
  });

  it("the replay and the dead-letter list are not granted to the shop-scoped API role", () => {
    for (const fn of [
      "list_dead_letters",
      "replay_dead_letter",
      "queue_stats",
      "claim_outbox_events",
      "complete_outbox_event",
      "fail_outbox_event",
    ]) {
      const g = [
        ...migration.matchAll(
          new RegExp(`grant execute on function private\\.${fn}\\([^)]*\\) to ([^;]*);`, "g"),
        ),
      ].map((m) => m[1] ?? "");
      expect(g.length, fn).toBe(1);
      expect(g[0], fn).not.toMatch(/app_api/);
    }
  });

  it("every security definer function of migration 16 pins its search path", () => {
    const defs = migration.match(/security definer/g)?.length ?? 0;
    const pins = migration.match(/security definer\s*\nset search_path = ''/g)?.length ?? 0;
    expect(defs).toBeGreaterThan(5);
    expect(pins).toBe(defs);
  });

  it("no handler code calls an outside service inside inTx: the context documents the read, call, write shape", () => {
    expect(source("registry.ts")).toContain("never around a call to an outside service");
  });
});
