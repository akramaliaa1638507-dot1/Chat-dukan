import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 33-2B-1: plain text checks over the call rate check.
const g = readFileSync(new URL("./gateway.ts", import.meta.url), "utf8");
const sqlPorts = readFileSync(new URL("./sql-ports.ts", import.meta.url), "utf8");
const migration = readFileSync(
  new URL(
    "../../../../../supabase/migrations/20261122140000_ai_run_conversation.sql",
    import.meta.url,
  ),
  "utf8",
);
const config = readFileSync(new URL("../../../config.ts", import.meta.url), "utf8");
const worker = readFileSync(new URL("../../../worker.ts", import.meta.url), "utf8");
const callers = ["../pipeline/handler.ts", "../voice/handler.ts", "../images/job.ts"].map(
  (f) => [f, readFileSync(new URL(f, import.meta.url), "utf8")] as const,
);

describe("call rate check (phase 33-2B-1)", () => {
  it("runs right after the budget and before the route, in the text call and in transcription", () => {
    expect(g.match(/await rateRefusal\(ctx\)/g)).toHaveLength(2);
    const parts = g.split("await rateRefusal(ctx)");
    expect(parts[0]!.lastIndexOf("ports.budget(ctx)")).toBeGreaterThan(
      parts[0]!.lastIndexOf("ports.isBlocked"),
    );
    expect(g.indexOf("rateRefusal(ctx)")).toBeLessThan(g.indexOf("getActivePrompts("));
  });
  it("refuses as over_budget and fails closed when the rate cannot be read", () => {
    expect(g).toMatch(/catch \{\s*return "rate_unavailable";/);
    expect(g).toMatch(/refuse\("over_budget", rateStop\)/);
    expect(g).toMatch(/refuse\("over_budget", rateStopAudio\)/);
  });
  it("the rate SQL only reads, counts real calls for the limits and rate refusals for the pause", () => {
    const sql = /async rate\(ctx\)[\s\S]*?async limits/.exec(sqlPorts)?.[0] ?? "";
    expect(sql.length).toBeGreaterThan(300);
    expect(sql).not.toMatch(/\b(insert|update|delete|alter|drop)\b/i);
    expect(sql).toContain("'ok', 'provider_failed', 'bad_output'");
    expect(sql).toMatch(
      /r\.status = 'over_budget' and r\.error_reason in \('shop_rate', 'conversation_rate'\)/,
    );
  });
  it("the migration adds one nullable column with no foreign key and no other change", () => {
    expect(migration).toMatch(/add column conversation_id uuid;/);
    // The column line above is the nullable proof; the partial index of the migration says `where conversation_id is not null`, so the words are not banned as a whole.
    expect(migration).not.toMatch(/references|drop |update public|delete from/i);
  });
  it("the three customer callers pass the conversation, and the worker passes the limits from the environment", () => {
    for (const [f, src] of callers)
      expect(src, f).toMatch(
        /correlationId: `\$\{ctx\.event\.eventType\}:\$\{messageId\}`, conversationId \}/,
      );
    expect(worker).toContain("shopPerMinute: config.AI_SHOP_CALLS_PER_MINUTE");
    expect(worker).toContain("conversationPerHour: config.AI_CONVERSATION_CALLS_PER_HOUR");
    expect(config).toMatch(/AI_SHOP_CALLS_PER_MINUTE: z\.coerce/);
    expect(config).toMatch(/AI_CONVERSATION_CALLS_PER_HOUR: z\.coerce/);
  });

  it("the automatic pause only turns a switch ON: no release, no platform switch, no tool switch, and the gateway never writes it itself", () => {
    const sql = /async pause\(ctx\)[\s\S]*?async recordRun/.exec(sqlPorts)?.[0] ?? "";
    expect(sql.length).toBeGreaterThan(300);
    expect(sql).toContain("values ('shop', $1, null, $2, null, 'blocked', $3, null)");
    expect(sql).toContain("where public.ai_kill_switches.state = 'released'");
    expect(sql).not.toMatch(/state = 'released'\s*,|set state = 'released'/);
    expect(g).not.toMatch(/ai_kill_switches|insert into/);
    expect(g).toMatch(/a\.pause && ports\.pause/);
  });
  it("the pause setting comes from the environment and 0 means off", () => {
    expect(config).toMatch(/AI_AUTO_PAUSE_REFUSALS: z\.coerce\.number\(\)\.int\(\)\.min\(0\)/);
    expect(worker).toContain("pauseAfterRefusals: config.AI_AUTO_PAUSE_REFUSALS");
  });
});
