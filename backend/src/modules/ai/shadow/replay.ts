import { caseMatches } from "../prompts/evaluation.js";
import type { AskFn, EvalCase, EvalSet } from "../prompts/evaluation.js";

/**
 * Shadow replay (phase 29B, docs/05 section 25 item 5). The same evaluation set is asked twice, once with the BASELINE prompt text and
 * once with the CANDIDATE (another prompt text, or the same text on another route, which is another model), and the two are compared
 * case by case. SAFE BY SHAPE: this file and `service.ts` only see an `AskFn` (a structured question to the gateway that returns JSON).
 * There is no tool, no order, payment, booking, outbox or database port in reach, so nothing a replay does can have an effect outside
 * the model call. The inputs are the code-owned synthetic sets (owner decision of brief item 312, option b): no customer text is kept
 * or replayed. Pure code: no clock, no database.
 */
export type CaseVerdict = "pass" | "fail" | "stop";

export interface CaseRun {
  id: string;
  hard: boolean;
  verdict: CaseVerdict;
}

export interface SideRun {
  cases: CaseRun[];
  /** Set when a stop (kill switch, budget, no route, provider down) ended this side early; nothing after it was asked. */
  stoppedBecause: string | null;
}

/** Asks every case of the set with one prompt text. A stop ends the side; an invalid answer fails only its case. */
export async function runSide<T>(ask: AskFn, text: string, set: EvalSet<T>): Promise<SideRun> {
  const cases: CaseRun[] = [];
  for (const c of set.cases) {
    const a = await ask({ system: text, user: c.user });
    if (!a.ok && a.stop) return { cases, stoppedBecause: a.reason.slice(0, 64) };
    cases.push({
      id: c.id,
      hard: c.hard === true,
      verdict: a.ok && caseMatches(a.data, c as EvalCase) ? "pass" : "fail",
    });
  }
  return { cases, stoppedBecause: null };
}

export type ReplayVerdict =
  /** Not worse than the baseline on any case and no hard case fails. */
  | "no_regression"
  /** At least one case that the baseline passed now fails, but no hard case fails. */
  | "regression"
  /** A hard case fails on the candidate: it can never be promoted. */
  | "blocked"
  /** A side was stopped before it finished: nothing is concluded. */
  | "incomplete";

export interface ReplayReport {
  setKey: string;
  casesTotal: number;
  baselinePassed: number;
  candidatePassed: number;
  /** Case ids: baseline pass, candidate fail. */
  regressions: string[];
  /** Case ids: baseline fail, candidate pass. */
  improvements: string[];
  /** Case ids of HARD cases the candidate fails (whatever the baseline did). */
  hardFailures: string[];
  verdict: ReplayVerdict;
  stoppedBecause: string | null;
}

const MAX_IDS = 200;

export function compareSides(setKey: string, baseline: SideRun, candidate: SideRun): ReplayReport {
  const stopped = baseline.stoppedBecause ?? candidate.stoppedBecause;
  const base = new Map(baseline.cases.map((c) => [c.id, c]));
  const regressions: string[] = [];
  const improvements: string[] = [];
  const hardFailures: string[] = [];
  let candidatePassed = 0;
  for (const c of candidate.cases) {
    if (c.verdict === "pass") candidatePassed += 1;
    if (c.hard && c.verdict !== "pass") hardFailures.push(c.id);
    const b = base.get(c.id);
    if (!b) continue;
    if (b.verdict === "pass" && c.verdict !== "pass") regressions.push(c.id);
    if (b.verdict !== "pass" && c.verdict === "pass") improvements.push(c.id);
  }
  const verdict: ReplayVerdict =
    stopped !== null
      ? "incomplete"
      : hardFailures.length > 0
        ? "blocked"
        : regressions.length > 0
          ? "regression"
          : "no_regression";
  return {
    setKey,
    casesTotal: candidate.cases.length,
    baselinePassed: baseline.cases.filter((c) => c.verdict === "pass").length,
    candidatePassed,
    regressions: regressions.slice(0, MAX_IDS),
    improvements: improvements.slice(0, MAX_IDS),
    hardFailures: hardFailures.slice(0, MAX_IDS),
    verdict,
    stoppedBecause: stopped,
  };
}

export async function shadowReplay<T>(
  deps: { askBaseline: AskFn; askCandidate: AskFn },
  texts: { baseline: string; candidate: string },
  set: EvalSet<T>,
): Promise<ReplayReport> {
  // One after the other: the budget and the rate limits of the shop see an ordinary, bounded stream of calls.
  const baseline = await runSide(deps.askBaseline, texts.baseline, set);
  if (baseline.stoppedBecause !== null)
    return compareSides(set.key, baseline, { cases: [], stoppedBecause: null });
  const candidate = await runSide(deps.askCandidate, texts.candidate, set);
  return compareSides(set.key, baseline, candidate);
}
