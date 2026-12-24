import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 95: text checks over the nightly report job. They fail when the job writes a report or an alert without the checks of phase 94, when the
// figures are read with the worker's own rights, when the alert can carry data or an AI text, when the email carries a link, or when anything
// new reads a table.
const dir = new URL("./", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (f: string): string => strip(readFileSync(new URL(f, dir), "utf8"));

describe("platform report job: what it may do", () => {
  it("only repo.ts runs SQL, and it calls exactly the worker-only functions of migrations 39 and 43", () => {
    for (const f of files.filter((x) => x !== "repo.ts"))
      expect(read(f), f).not.toMatch(/\.query\(|inJobTx|inShopTx|inUserTx|inAgentTx|db\/pool/);
    const names = [
      ...new Set([...read("repo.ts").matchAll(/private\.([a-z_]+)\(/g)].map((m) => m[1])),
    ].sort();
    expect(names).toEqual([
      "mark_platform_report_delivered",
      "platform_report_agent",
      "platform_reports_to_deliver",
      "purge_platform_ai_runs",
      "purge_platform_reports",
    ]);
    expect(read("repo.ts")).not.toMatch(
      /\b(insert into|update public|delete from|public\.platform_|public\.ai_)/i,
    );
  });
  it("the figures are read only after `set local role app_platform_ai`, in the same transaction, and the source SQL is the phase 91 text", () => {
    const r = read("repo.ts");
    expect(r).toContain("set local role ${PLATFORM_ROLE}");
    expect(r).toContain('PLATFORM_ROLE = "app_platform_ai"');
    expect(r.indexOf("set local role")).toBeLessThan(r.indexOf("createPlatformOpsSource(q)"));
    expect(r).not.toMatch(/\bselect\b[^"`]*\bplatform_ops\b/i);
  });
  it("a report is made only through produceReport (its store, its check and its narrative rules); the job never stores a narrative itself", () => {
    const run = read("run.ts");
    expect(run).toContain("produceReport(");
    expect(run).not.toMatch(/finishReport|storeReport|checkNarrative|callPrompt|gateway/);
  });
  it("the alert is fixed text: it is built from codes by render.ts, and no narrative or table text goes into it", () => {
    const run = read("run.ts");
    expect(run).toContain("renderAlert(failures, now)");
    const render = read("render.ts");
    const alert = render.slice(render.indexOf("export function renderAlert"));
    expect(alert).not.toMatch(/narrative|tables|sections|rows/);
    expect(alert).toContain("token(f.code)");
  });
  it("the alert and the delivery run even when the AI is switched off; only generation is held back", () => {
    const run = read("run.ts");
    const gen = run.indexOf("if (deps.aiDisabled)");
    const del = run.indexOf("deps.repo.toDeliver()");
    expect(gen).toBeGreaterThan(-1);
    expect(del).toBeGreaterThan(gen);
    expect(run.slice(del)).not.toMatch(/aiDisabled/);
  });
  it("a report is marked delivered only after the email was sent, and only the ones whose text was in it", () => {
    const run = read("run.ts");
    expect(run.indexOf("email.send(deps.ownerEmail, { subject: digest.subject")).toBeLessThan(
      run.indexOf("markDelivered("),
    );
    expect(run).toContain("for (const id of digest.included)");
  });
  it("the email text holds no link and no markup, and cuts shop ids; the digest is size capped", () => {
    const r = read("render.ts");
    expect(r).not.toMatch(/https?:|<a |<b>|href|<html/i);
    expect(r).toContain('column === "shop_id" ? s.slice(0, 8) : s');
    expect(r).toContain("MAX_DIGEST_CHARS");
    expect(r).toContain("MAX_ROWS_PER_SECTION");
  });
  it("nothing here reads the environment, the random generator or the network, or sends anything but through the EmailSender it is given", () => {
    for (const f of files) {
      expect(read(f), f).not.toMatch(
        /process\.env|Date\.now|Math\.random|fetch\(|sendgrid|console\./i,
      );
    }
  });
  it("every call of the job is a job transaction with no shop: no shop id appears anywhere", () => {
    for (const f of files) expect(read(f), f).not.toMatch(/shopId|app\.shop_id|inShopTx/);
  });
  it("the plan has exactly the four kinds and two cadences", () => {
    const s = read("schedule.ts");
    expect(s).toContain("REPORT_KINDS");
    expect(s).toContain("getUTCDay() === 1");
    expect(s).toContain("yesterdayPeriod(now)");
    expect(s).toContain("lastSevenDaysPeriod(now)");
  });
});
