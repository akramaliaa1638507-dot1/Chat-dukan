import { describe, expect, it } from "vitest";
import { pino } from "pino";
import { runPlatformReports } from "./run.js";
import type { PlatformJobDeps } from "./run.js";
import type { PlatformJobRepo, StoredReport } from "./repo.js";
import type { EmailSender } from "../../notifications/providers.js";
import type { Narrator } from "../platform-narrative/index.js";
import type { ReportStore } from "../platform-narrative/index.js";
import { emptySource, tables } from "../platform-narrative/fixtures.test-support.js";

// Phase 95: the nightly job with fakes. 2026-12-08 is a Tuesday (4 reports), 2026-12-07 a Monday (8 reports).
const logger = pino({ level: "silent" });
const live = () => new AbortController().signal;
const AGENT = "33333333-3333-4333-8333-333333333333";
const OWNER = "owner@example.com";
const TUE = new Date("2026-12-08T05:30:00Z");
const MON = new Date("2026-12-07T05:30:00Z");

interface Opts {
  now?: Date;
  agent?: string | null;
  existing?: boolean;
  narrative?: "ok" | "none";
  buildFails?: string[];
  /* only the AI cost report reads the hand-entered costs, so only it fails */ email?: boolean;
  owner?: string | null;
  aiDisabled?: boolean;
  pending?: StoredReport[];
  sendFails?: (n: number) => boolean;
  markFails?: boolean;
  purgeFails?: boolean;
  toDeliverFails?: boolean;
  agentFails?: boolean;
}
function make(o: Opts = {}) {
  const log: string[] = [];
  const sent: { to: string; subject: string; text: string }[] = [];
  const marked: string[] = [];
  const repo: PlatformJobRepo = {
    agentId: async () => {
      if (o.agentFails) throw new Error("db");
      return o.agent === undefined ? AGENT : o.agent;
    },
    toDeliver: async () => {
      if (o.toDeliverFails) throw new Error("db");
      return o.pending ?? [];
    },
    markDelivered: async (id) => {
      if (o.markFails) throw new Error("db");
      marked.push(id);
    },
    purge: async () => {
      if (o.purgeFails) throw new Error("db");
      log.push("purge");
      return { reports: 2, runs: 5 };
    },
  };
  const store: ReportStore = {
    storeReport: async (kind, period) => {
      log.push(`store ${kind} ${period.start}..${period.end}`);
      return { reportId: `id-${kind}-${period.start}`, created: !o.existing };
    },
    finishReport: async () => {
      log.push("finish");
    },
  };
  const narrator: Narrator = {
    narrate: async () => {
      log.push("narrate");
      return o.narrative === "none"
        ? { narrative: null, reason: "blocked:no_prompt" }
        : { narrative: "Quiet day." };
    },
  };
  const source = {
    ...emptySource(),
    ...(o.buildFails
      ? {
          costEntriesCurrent: async () => {
            throw Object.assign(new Error("secret view detail"), { name: "ReportInputTooLarge" });
          },
        }
      : {}),
  };
  const email: EmailSender = {
    send: async (to, m) => {
      if (o.sendFails?.(sent.length + 1)) {
        sent.push({ to: "FAILED", ...m });
        throw new Error("sendgrid");
      }
      sent.push({ to, ...m });
    },
  };
  const deps: PlatformJobDeps = {
    repo,
    source,
    store,
    narrator,
    email: o.email === false ? null : email,
    ownerEmail: o.owner === undefined ? OWNER : o.owner,
    aiDisabled: o.aiDisabled ?? false,
    now: () => o.now ?? TUE,
  };
  return { deps, log, sent, marked };
}
const stored = (id: string): StoredReport => ({
  reportId: id,
  kind: "ai_cost",
  period: { start: "2026-12-07", end: "2026-12-07" },
  tables: tables(),
  narrative: "Quiet day.",
  narrativeChecked: true,
  createdAt: "2026-12-08 05:30:00+00",
});

describe("runPlatformReports: generate", () => {
  it("makes the four daily reports, with a narrative each, and mentions nothing to the owner when all is well", async () => {
    const m = make();
    const n = await runPlatformReports(m.deps, { signal: live(), logger });
    expect(n).toMatchObject({
      planned: 4,
      created: 4,
      existing: 0,
      narrated: 4,
      tablesOnly: 0,
      failed: 0,
      blocked: 0,
      alerted: 0,
      purgedReports: 2,
      purgedRuns: 5,
    });
    expect(m.log.filter((l) => l.startsWith("store"))).toHaveLength(4);
    expect(m.sent).toHaveLength(0);
  });
  it("on a Monday it also makes the four weekly reports", async () => {
    const n = await runPlatformReports(make({ now: MON }).deps, { signal: live(), logger });
    expect(n).toMatchObject({ planned: 8, created: 8, narrated: 8 });
  });
  it("a second run finds the reports and asks the model for nothing", async () => {
    const m = make({ existing: true });
    const n = await runPlatformReports(m.deps, { signal: live(), logger });
    expect(n).toMatchObject({ planned: 4, created: 0, existing: 4, narrated: 0 });
    expect(m.log).not.toContain("narrate");
  });
  it("no active platform agent: nothing is made, and the owner is told (the lookup comes before any report)", async () => {
    const m = make({ agent: null });
    const n = await runPlatformReports(m.deps, { signal: live(), logger });
    expect(n).toMatchObject({ planned: 0, blocked: 1 });
    expect(m.log.some((l) => l.startsWith("store"))).toBe(false);
    expect(m.sent).toHaveLength(1);
    expect(m.sent[0]!.text).toContain("- job: agent_not_active");
  });
  it("the emergency AI switch stops generation, but delivery, the purge and the alert still run", async () => {
    const m = make({ aiDisabled: true, pending: [stored("r1")] });
    const n = await runPlatformReports(m.deps, { signal: live(), logger });
    expect(n).toMatchObject({ planned: 0, blocked: 1, delivered: 1, purgedReports: 2, alerted: 1 });
    expect(m.sent.map((s) => s.subject)).toEqual([
      "ChatDukan platform reports 2026-12-08",
      "ChatDukan ALERT: platform reports 2026-12-08",
    ]);
    expect(m.sent[1]!.text).toContain("ai_switch_off");
  });
  it("a report that cannot be built fails alone; the other kinds go on; the alert names the code, not the message", async () => {
    const m = make({ buildFails: ["ai_usage"] });
    const n = await runPlatformReports(m.deps, { signal: live(), logger });
    expect(n).toMatchObject({ planned: 4, failed: 1, created: 3, alerted: 1 });
    const alert = m.sent.at(-1)!;
    expect(alert.text).toContain("- ai_cost 2026-12-07: build_ReportInputTooLarge");
    expect(alert.text).not.toContain("secret view detail");
  });
  it("no narrative: the report is kept as tables only, and the alert says why (the code of the gateway or the check)", async () => {
    const m = make({ narrative: "none" });
    const n = await runPlatformReports(m.deps, { signal: live(), logger });
    expect(n).toMatchObject({ created: 4, narrated: 0, tablesOnly: 4, alerted: 1 });
    expect(m.sent.at(-1)!.text).toContain("narrative_blocked:no_prompt");
  });
  it("a database error while looking up the agent is one failure, and the rest of the job still runs", async () => {
    const m = make({ agentFails: true });
    const n = await runPlatformReports(m.deps, { signal: live(), logger });
    expect(n).toMatchObject({ planned: 0, failed: 1, purgedReports: 2, alerted: 1 });
  });
  it("stops making reports when told to", async () => {
    const c = new AbortController();
    c.abort();
    const n = await runPlatformReports(make().deps, { signal: c.signal, logger });
    expect(n.planned).toBe(0);
  });
});

describe("runPlatformReports: deliver", () => {
  it("sends ONE email to the owner with every waiting report and marks exactly those", async () => {
    const m = make({ pending: [stored("r1"), stored("r2")] });
    const n = await runPlatformReports(m.deps, { signal: live(), logger });
    expect(m.sent).toHaveLength(1);
    expect(m.sent[0]!.to).toBe(OWNER);
    expect(m.marked).toEqual(["r1", "r2"]);
    expect(n).toMatchObject({ delivered: 2, deliveryFailed: 0 });
  });
  it("nothing waiting: no email", async () => {
    const m = make();
    await runPlatformReports(m.deps, { signal: live(), logger });
    expect(m.sent).toHaveLength(0);
  });
  it("a failed email marks nothing (the reports are tried again tomorrow) and raises the alert", async () => {
    const m = make({ pending: [stored("r1")], sendFails: (n) => n === 1 });
    const n = await runPlatformReports(m.deps, { signal: live(), logger });
    expect(m.marked).toEqual([]);
    expect(n).toMatchObject({ delivered: 0, deliveryFailed: 1, alerted: 1 });
    expect(m.sent.at(-1)!.text).toContain("deliver_");
  });
  it("an email that went out but could not be marked is counted, and does not stop the others", async () => {
    const m = make({ pending: [stored("r1"), stored("r2")], markFails: true });
    const n = await runPlatformReports(m.deps, { signal: live(), logger });
    expect(n).toMatchObject({ delivered: 0, deliveryFailed: 2 });
  });
  it("a read error of the waiting list is a failure of the job, not a crash", async () => {
    const n = await runPlatformReports(make({ toDeliverFails: true }).deps, {
      signal: live(),
      logger,
    });
    expect(n).toMatchObject({ deliveryFailed: 1, alerted: 1, purgedReports: 2 });
  });
  it("no sender or no owner address: reports are stored and not emailed; nothing is sent, not even an alert", async () => {
    for (const o of [{ email: false }, { owner: null }] as Opts[]) {
      const m = make({ ...o, pending: [stored("r1")], agent: null });
      const n = await runPlatformReports(m.deps, { signal: live(), logger });
      expect(n).toMatchObject({ deliverySkipped: 1, delivered: 0, alerted: 0 });
      expect(m.sent).toHaveLength(0);
      expect(m.marked).toEqual([]);
    }
  });
});

describe("runPlatformReports: purge and alert", () => {
  it("a failing purge is counted as a problem and does not undo the rest", async () => {
    const m = make({ purgeFails: true });
    const n = await runPlatformReports(m.deps, { signal: live(), logger });
    expect(n).toMatchObject({ created: 4, purgedReports: 0, alerted: 1 });
    expect(m.sent.at(-1)!.text).toContain("purge_");
  });
  it("a failing alert email is not an error of the job", async () => {
    const m = make({ agent: null, sendFails: () => true });
    await expect(runPlatformReports(m.deps, { signal: live(), logger })).resolves.toMatchObject({
      blocked: 1,
      alerted: 0,
    });
  });
  it("the alert is one email for all problems of a run, and is fixed text (it holds no figure of any report)", async () => {
    const m = make({ narrative: "none", buildFails: ["x"] });
    await runPlatformReports(m.deps, { signal: live(), logger });
    const alerts = m.sent.filter((s) => s.subject.includes("ALERT"));
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.text).not.toMatch(/1250500|cost_micro/);
  });
});
