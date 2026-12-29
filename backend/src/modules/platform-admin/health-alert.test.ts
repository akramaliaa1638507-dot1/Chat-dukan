import { describe, expect, it } from "vitest";
import { runHealthAlert, type HealthAlertDeps } from "./health-alert.js";

const quiet = { dead_jobs: 0, job_wait_seconds: 0, webhook_wait_seconds: 0, ai_runs: 0, ai_failed: 0 };

function build(opts: { measures?: object; due?: string[]; fail?: boolean; owner?: string | null }) {
  const sent: string[] = [];
  const marked: unknown[] = [];
  const tx = {
    inJobTx: (_shop: string | null, fn: (q: unknown) => unknown) =>
      Promise.resolve(
        fn({
          query: (sql: string, params?: unknown[]) => {
            if (sql.includes("worker_health")) return Promise.resolve({ rows: [{ v: { ...quiet, ...opts.measures } }] });
            if (sql.includes("health_alerts_due")) return Promise.resolve({ rows: [{ v: opts.due ?? [] }] });
            marked.push(params?.[0]);
            return Promise.resolve({ rows: [] });
          },
        }),
      ),
  } as unknown as HealthAlertDeps["tx"];
  const email = {
    send: (_to: string, m: { text: string }) => {
      if (opts.fail) return Promise.reject(new Error("down"));
      sent.push(m.text);
      return Promise.resolve();
    },
  };
  const deps: HealthAlertDeps = { tx, email, ownerEmail: opts.owner === undefined ? "owner@example.test" : opts.owner };
  return { deps, sent, marked };
}

describe("runHealthAlert", () => {
  it("sends nothing when quiet", async () => {
    const t = build({});
    expect(await runHealthAlert(t.deps)).toEqual({ alerts: 0, sent: 0 });
    expect(t.sent).toEqual([]);
  });
  it("sends only the checks that are due and marks them", async () => {
    const t = build({ measures: { dead_jobs: 2, job_wait_seconds: 400 }, due: ["job_wait"] });
    expect(await runHealthAlert(t.deps)).toEqual({ alerts: 2, sent: 1 });
    expect(t.sent[0]).toContain("400 seconds");
    expect(t.sent[0]).not.toContain("Failed jobs");
    expect(t.marked).toEqual([["job_wait"]]);
  });
  it("does not mark when the email fails", async () => {
    const t = build({ measures: { dead_jobs: 1 }, due: ["dead_jobs"], fail: true });
    await expect(runHealthAlert(t.deps)).rejects.toThrow("down");
    expect(t.marked).toEqual([]);
  });
  it("skips without an owner address", async () => {
    const t = build({ measures: { dead_jobs: 1 }, owner: null });
    expect(await runHealthAlert(t.deps)).toEqual({ alerts: 1, sent: 0, noEmail: 1 });
  });
});
