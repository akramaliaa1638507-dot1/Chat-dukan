/**
 * Prompt version vocabulary (phase 25A, docs/05 section 15, docs/01 section 17.2 item 1). One list per concept.
 * The database has the same states and the same allowed moves in migration 27 (`prompt_versions_guard`);
 * a test in the backend compares the two, so one cannot change without the other.
 */

export const PROMPT_STATUSES = ["draft", "evaluating", "approved", "active", "retired"] as const;
export type PromptStatus = (typeof PROMPT_STATUSES)[number];

/** Whose prompt it is: the shared one written by us (platform) or one that belongs to a single shop. */
export const PROMPT_SCOPES = ["shop", "platform"] as const;
export type PromptScope = (typeof PROMPT_SCOPES)[number];

export const EVAL_OUTCOMES = ["pending", "passed", "failed", "error"] as const;
export type EvalOutcome = (typeof EVAL_OUTCOMES)[number];

/**
 * The only legal moves of a prompt version. Anything not listed is refused by the database.
 *  draft to evaluating: submit for evaluation
 *  evaluating to draft: back to editing (for example after a failed run)
 *  evaluating to approved: needs a PASSED evaluation run of exactly this text and a human approver
 *  approved to active: activation (the old active version of the slot is retired in the same step)
 *  retired to active: rollback (only a version that was approved once)
 *  approved or active to retired: retire, with a reason
 */
export const PROMPT_TRANSITIONS: Readonly<Record<PromptStatus, readonly PromptStatus[]>> = {
  draft: ["evaluating"],
  evaluating: ["draft", "approved"],
  approved: ["active", "retired"],
  active: ["retired"],
  retired: ["active"],
};

export function canMovePrompt(from: PromptStatus, to: PromptStatus): boolean {
  return PROMPT_TRANSITIONS[from].includes(to);
}

/** Only a draft may have its text or answer schema changed. */
export function promptTextIsEditable(status: PromptStatus): boolean {
  return status === "draft";
}

/**
 * The gate, as a pure rule for code that wants to ask before it tries (the database enforces it anyway):
 * a run counts only when it passed, belongs to this version, and was made for exactly this text.
 */
export function evalRunPassesGate(
  run: { promptVersionId: string; contentHash: string; outcome: EvalOutcome },
  version: { id: string; contentHash: string },
): boolean {
  return (
    run.outcome === "passed" &&
    run.promptVersionId === version.id &&
    run.contentHash === version.contentHash
  );
}

/** Score as thousandths (integers, no float): 0.95 is 950. Rounds down, so a near miss never rounds up into a pass. */
export function scoreMilli(casesPassed: number, casesTotal: number): number {
  if (
    !Number.isInteger(casesPassed) ||
    !Number.isInteger(casesTotal) ||
    casesTotal <= 0 ||
    casesPassed < 0 ||
    casesPassed > casesTotal
  )
    return 0;
  return Math.floor((casesPassed * 1000) / casesTotal);
}
