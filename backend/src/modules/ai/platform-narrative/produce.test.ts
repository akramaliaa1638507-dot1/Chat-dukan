import { describe, expect, it } from "vitest";
import { produceReport } from "./produce.js";
import { emptySource } from "./fixtures.test-support.js";
import type { ReportStore } from "./store.js";
import type { Narrator } from "./narrate.js";

// Phase 94: one report from start to end, with a fake store and a fake narrator.
const AGENT = "33333333-3333-4333-8333-333333333333";
const input = {
  kind: "ai_usage" as const,
  period: { start: "2026-12-01", end: "2026-12-07" },
  agentId: AGENT,
  correlationId: "report-1",
};
const now = () => new Date("2026-12-08T03:00:00.000Z");

function setup(
  opts: { created?: boolean; narrator?: Narrator["narrate"]; finish?: () => Promise<void> } = {},
) {
  const log: string[] = [];
  const store: ReportStore = {
    storeReport: async (kind, period, tables, agent) => {
      log.push(`store ${kind} ${period.start} ${tables.kind} ${agent}`);
      return { reportId: "44444444-4444-4444-8444-444444444444", created: opts.created ?? true };
    },
    finishReport: async (id, text) => {
      log.push(`finish ${id} ${text}`);
      await (opts.finish ?? (async () => {}))();
    },
  };
  const narrator: Narrator = {
    narrate:
      opts.narrator ??
      (async () => {
        log.push("narrate");
        return { narrative: "All quiet." };
      }),
  };
  return { deps: { source: emptySource(), store, narrator, now }, log };
}

describe("produceReport", () => {
  it("builds the figures, stores the report, gets the narrative and stores it", async () => {
    const { deps, log } = setup();
    expect(await produceReport(deps, input)).toEqual({
      reportId: "44444444-4444-4444-8444-444444444444",
      created: true,
      narrative: "stored",
      reason: null,
    });
    expect(log).toEqual([
      `store ai_usage 2026-12-01 ai_usage ${AGENT}`,
      "narrate",
      "finish 44444444-4444-4444-8444-444444444444 All quiet.",
    ]);
  });
  it("a report that already exists is left alone: no model call, no second narrative", async () => {
    const { deps, log } = setup({ created: false });
    expect(await produceReport(deps, input)).toMatchObject({
      created: false,
      narrative: "existing",
    });
    expect(log).toHaveLength(1);
  });
  it("no narrative means the report stays as tables and nothing is finished", async () => {
    const { deps, log } = setup({
      narrator: async () => ({ narrative: null, reason: "check:figure_not_in_tables" }),
    });
    expect(await produceReport(deps, input)).toMatchObject({
      created: true,
      narrative: "none",
      reason: "check:figure_not_in_tables",
    });
    expect(log.some((l) => l.startsWith("finish"))).toBe(false);
  });
  it("a failing finish after the report is stored does not throw", async () => {
    const { deps } = setup({
      finish: async () => {
        throw new Error("already set");
      },
    });
    expect(await produceReport(deps, input)).toMatchObject({
      created: true,
      narrative: "not_stored",
      reason: "finish_failed",
    });
  });
  it("a failure while building the figures is thrown, and nothing is stored or asked", async () => {
    const { deps, log } = setup();
    const broken = {
      ...deps,
      source: {
        ...emptySource(),
        aiUsageDaily: async () => {
          throw new Error("view failed");
        },
      },
    };
    await expect(produceReport(broken, input)).rejects.toThrow();
    expect(log).toHaveLength(0);
  });
});
