import { buildReport } from "../platform-reports/index.js";
import type { Period, PlatformOpsSource, ReportKind } from "../platform-reports/index.js";
import type { Narrator } from "./narrate.js";
import type { ReportStore } from "./store.js";

/**
 * Phase 94: one report, start to end: the backend builds the figures, the report row is stored, the model writes the narrative, the check accepts it
 * or not, and an accepted one is stored. A report that already exists (the job ran twice) is found and left alone: no second model call.
 * Errors of building the figures (input too large, report too large) are thrown, because there is no report then. After the row is stored nothing
 * throws: a missing narrative only means the report goes out as tables.
 */
export type NarrativeStatus = "stored" | "none" | "existing" | "not_stored";
export interface ProducedReport {
  reportId: string;
  created: boolean;
  narrative: NarrativeStatus;
  reason: string | null;
}

export interface ProduceDeps {
  source: PlatformOpsSource;
  store: ReportStore;
  narrator: Narrator;
  now: () => Date;
}
export interface ProduceInput {
  kind: ReportKind;
  period: Period;
  agentId: string;
  correlationId: string;
}

export async function produceReport(
  deps: ProduceDeps,
  input: ProduceInput,
): Promise<ProducedReport> {
  const tables = await buildReport(input.kind, deps.source, input.period, deps.now());
  const stored = await deps.store.storeReport(input.kind, input.period, tables, input.agentId);
  if (!stored.created)
    return { reportId: stored.reportId, created: false, narrative: "existing", reason: null };
  const out = await deps.narrator.narrate(tables, {
    agentId: input.agentId,
    correlationId: input.correlationId,
  });
  if (out.narrative === null)
    return { reportId: stored.reportId, created: true, narrative: "none", reason: out.reason };
  try {
    await deps.store.finishReport(stored.reportId, out.narrative);
  } catch {
    return {
      reportId: stored.reportId,
      created: true,
      narrative: "not_stored",
      reason: "finish_failed",
    };
  }
  return { reportId: stored.reportId, created: true, narrative: "stored", reason: null };
}
