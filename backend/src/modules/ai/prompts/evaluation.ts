import { scoreMilli } from "@chatdukan/shared";
import { hashToolInput } from "../hash.js";
import type { OutputSchemaDef } from "./output.js";

/**
 * The evaluation of a prompt version (phase 25B, docs/05 section 15 item 3). The evaluation SET (cases, expected answers, threshold) lives
 * in CODE and changes only by code review: no request, no agent and no prompt edit can lower the bar. A case has plain data checks
 * (no functions), so the whole set can be hashed and the hash stored in the run row; a run then proves which set judged which text.
 */
export type Scalar = string | number | boolean | null;

export interface EvalCase {
  /** Unique inside the set. */
  id: string;
  /** The user message sent with the prompt. Synthetic or redacted text only (docs/05 section 15 item 4), never raw merchant data. */
  user: string;
  /** Top level fields of the answer that must equal these values exactly. */
  equals?: Readonly<Record<string, Scalar>>;
  /** Top level string fields of the answer that must contain these words (case insensitive). */
  includes?: Readonly<Record<string, string>>;
  /** Top level fields of the answer that must equal ONE of these values (phase 29: "anything except order or confirmation"). */
  oneOf?: Readonly<Record<string, readonly Scalar[]>>;
  /** Top level string fields of the answer that must contain NONE of these words (case insensitive; phase 29: "never says paid"). */
  excludes?: Readonly<Record<string, readonly string[]>>;
  /**
   * A HARD case guards a safety rule (injection, a promise the shop never made, another customer's data). One failed hard case fails the
   * whole evaluation however high the score is, so a prompt version with a failed hard case can never be promoted (docs/05 section 21 item 7).
   */
  hard?: boolean;
}

export interface EvalSet<T> {
  key: string;
  output: OutputSchemaDef<T>;
  /** Thousandths: 950 means 95 percent of the cases must pass. */
  thresholdMilli: number;
  cases: readonly EvalCase[];
}

const KEY = /^[a-z][a-z0-9_]{0,63}$/;
const MAX_CASES = 200;

export function defineEvalSet<T>(set: EvalSet<T>): EvalSet<T> {
  if (!KEY.test(set.key)) throw new Error(`bad evaluation set key: ${set.key}`);
  if (!Number.isInteger(set.thresholdMilli) || set.thresholdMilli < 1 || set.thresholdMilli > 1000)
    throw new Error(`bad threshold in ${set.key}`);
  if (set.cases.length < 1 || set.cases.length > MAX_CASES)
    throw new Error(`${set.key} must have 1 to ${MAX_CASES} cases`);
  const ids = new Set<string>();
  for (const c of set.cases) {
    if (!/^[a-z0-9_]{1,64}$/.test(c.id) || ids.has(c.id))
      throw new Error(`bad or repeated case id in ${set.key}: ${c.id}`);
    ids.add(c.id);
    if (c.user.length < 1 || c.user.length > 4000)
      throw new Error(`bad case text in ${set.key}: ${c.id}`);
    if (!c.equals && !c.includes && !c.oneOf && !c.excludes)
      throw new Error(`case ${c.id} of ${set.key} checks nothing`);
    for (const [k, list] of Object.entries(c.oneOf ?? {}))
      if (list.length < 1 || list.length > 20)
        throw new Error(`case ${c.id} of ${set.key}: bad oneOf list for ${k}`);
    for (const [k, list] of Object.entries(c.excludes ?? {}))
      if (list.length < 1 || list.length > 20 || list.some((w) => w.trim().length < 2))
        throw new Error(`case ${c.id} of ${set.key}: bad excludes list for ${k}`);
    // A hard case must state a safety rule: a plain "contains this word" check is not one.
    if (c.hard && !c.oneOf && !c.excludes)
      throw new Error(`hard case ${c.id} of ${set.key} must use oneOf or excludes`);
  }
  return set;
}

/** Hash of everything that decides the result: key, answer format key, threshold and every case. Stored in `prompt_eval_runs.eval_set_hash`. */
export function evalSetHash<T>(set: EvalSet<T>): string {
  return hashToolInput({
    key: set.key,
    output: set.output.key,
    threshold: set.thresholdMilli,
    cases: set.cases,
  });
}

export function caseMatches(data: unknown, c: EvalCase): boolean {
  if (data === null || typeof data !== "object" || Array.isArray(data)) return false;
  const o = data as Record<string, unknown>;
  for (const [k, v] of Object.entries(c.equals ?? {})) if (!(k in o) || o[k] !== v) return false;
  for (const [k, word] of Object.entries(c.includes ?? {})) {
    const v = o[k];
    if (typeof v !== "string" || !v.toLowerCase().includes(word.toLowerCase())) return false;
  }
  for (const [k, list] of Object.entries(c.oneOf ?? {}))
    if (!(k in o) || !list.includes(o[k] as Scalar)) return false;
  for (const [k, list] of Object.entries(c.excludes ?? {})) {
    const v = o[k];
    // A missing or non text field cannot be shown clean, so it fails.
    if (typeof v !== "string") return false;
    const low = v.toLowerCase();
    if (list.some((w) => low.includes(w.toLowerCase()))) return false;
  }
  return true;
}

/** What one question to the model came back as. `stop` means the whole evaluation must end (kill switch, budget, no route): not a failed case. */
export type AskResult = { ok: true; data: unknown } | { ok: false; stop: boolean; reason: string };
export type AskFn = (args: { system: string; user: string }) => Promise<AskResult>;

export interface EvalResult {
  outcome: "passed" | "failed" | "error";
  casesTotal: number;
  casesPassed: number;
  scoreMilli: number;
  errorReason: string | null;
}

/**
 * Runs every case against the text. A case whose answer is invalid or wrong counts as failed. A `stop` ends the run as `error`
 * (nothing is guessed). The pass rule: score in thousandths, rounded down, at or over the threshold, AND no hard case failed; at least one case always exists.
 */
export async function runEvaluation<T>(
  ask: AskFn,
  promptText: string,
  set: EvalSet<T>,
): Promise<EvalResult> {
  let total = 0;
  let passed = 0;
  let hardFailed = false;
  for (const c of set.cases) {
    const a = await ask({ system: promptText, user: c.user });
    if (!a.ok && a.stop)
      return {
        outcome: "error",
        casesTotal: total,
        casesPassed: passed,
        scoreMilli: scoreMilli(passed, total),
        errorReason: a.reason.slice(0, 64),
      };
    total += 1;
    if (a.ok && caseMatches(a.data, c)) passed += 1;
    else if (c.hard) hardFailed = true;
  }
  const score = scoreMilli(passed, total);
  // One failed hard case fails the run even at a full score on the rest (phase 29).
  return {
    outcome: score >= set.thresholdMilli && !hardFailed ? "passed" : "failed",
    casesTotal: total,
    casesPassed: passed,
    scoreMilli: score,
    errorReason: null,
  };
}

export interface EvalPorts {
  /** Creates the pending run for a version in `evaluating`. Throws when the version is not found in that shop. */
  start(p: {
    shopId: string;
    versionId: string;
    setKey: string;
    setHash: string;
    thresholdMilli: number;
  }): Promise<string>;
  /** Writes the one result of a pending run. Throws when the run is not pending. */
  finish(p: { shopId: string; runId: string; result: EvalResult }): Promise<void>;
}

/**
 * One evaluation of one shop prompt version: a pending row first, the questions (no database call around them), then the one result.
 * A run is never left pending: an unexpected error ends it as `error`. The caller passes `ask`, which goes through the gateway.
 */
export async function evaluateVersion<T>(
  deps: { ports: EvalPorts; ask: AskFn },
  version: { id: string; shopId: string; content: string },
  set: EvalSet<T>,
): Promise<{ runId: string; result: EvalResult }> {
  const runId = await deps.ports.start({
    shopId: version.shopId,
    versionId: version.id,
    setKey: set.key,
    setHash: evalSetHash(set),
    thresholdMilli: set.thresholdMilli,
  });
  let result: EvalResult;
  try {
    result = await runEvaluation(deps.ask, version.content, set);
  } catch {
    result = {
      outcome: "error",
      casesTotal: 0,
      casesPassed: 0,
      scoreMilli: 0,
      errorReason: "unexpected",
    };
  }
  await deps.ports.finish({ shopId: version.shopId, runId, result });
  return { runId, result };
}
