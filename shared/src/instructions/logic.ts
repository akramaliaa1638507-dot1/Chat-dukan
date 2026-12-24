import type { PromptVersionSummary } from "../schemas/prompts.js";

/**
 * The instruction box of a shop (phase 30): the free text the merchant writes for the customer chat AI. It is NOT a new object: it is the
 * shop's own prompt version of the task `customer_reply` for the agent `customer_chat` (phases 25A to 25C: versions, evaluation, approval,
 * switch on and off). Web and phone use this one file, so both screens offer the same moves in the same cases.
 * The text is added AFTER our own rules and can never change them (`composeSystemText`, backend); the screens say so in plain words.
 */
export const INSTRUCTION_BOX = {
  task: "customer_reply",
  agentKind: "customer_chat",
  outputSchemaKey: "reply_v1",
} as const;
export const INSTRUCTION_MAX = 20000;

export interface InstructionBoxState {
  /** The version the AI uses now, if any. */
  active: PromptVersionSummary | null;
  /** The newest version that is still being worked on: draft, evaluating or approved. At most one is shown. */
  working: PromptVersionSummary | null;
  /** The newest version that was switched off after it had been approved once: it can be switched on again (rollback). */
  rollback: PromptVersionSummary | null;
}

const ofBox = (p: PromptVersionSummary): boolean =>
  p.task === INSTRUCTION_BOX.task && p.agent_kind === INSTRUCTION_BOX.agentKind;

export function instructionBoxState(all: readonly PromptVersionSummary[]): InstructionBoxState {
  const mine = all.filter(ofBox).sort((a, b) => b.version - a.version);
  const active = mine.find((p) => p.status === "active") ?? null;
  const working =
    mine.find(
      (p) => p.status === "draft" || p.status === "evaluating" || p.status === "approved",
    ) ?? null;
  const rollback =
    active === null
      ? (mine.find((p) => p.status === "retired" && p.approved_at !== null) ?? null)
      : null;
  return { active, working, rollback };
}

export interface InstructionPermissions {
  /** ai.manage */
  canManage: boolean;
  /** ai.approve */
  canApprove: boolean;
}

export type InstructionMove =
  | "save"
  | "send_for_check"
  | "back_to_editing"
  | "approve"
  | "switch_on"
  | "switch_off"
  | "start_new"
  | "roll_back";

/** The latest evaluation outcome of the working version (from its detail), or null when there is none yet. */
export type LastCheck = "pending" | "passed" | "failed" | "error" | null;

/**
 * Which buttons the person sees. The server decides again on every call (permissions and the database rules); this only avoids showing
 * a button that will be refused.
 *  draft: save, send for check. evaluating: back to editing (any time), approve only after a PASSED check. approved: switch on.
 *  active: switch off, and start a new version (a new draft written from the active text). Nothing active and nothing in work: start new.
 */
export function instructionMoves(
  state: InstructionBoxState,
  who: InstructionPermissions,
  lastCheck: LastCheck,
): InstructionMove[] {
  const moves: InstructionMove[] = [];
  const w = state.working;
  if (w !== null) {
    if (w.status === "draft" && who.canManage) moves.push("save", "send_for_check");
    if (w.status === "evaluating") {
      if (who.canManage) moves.push("back_to_editing");
      if (who.canApprove && lastCheck === "passed") moves.push("approve");
    }
    if (w.status === "approved" && who.canApprove) moves.push("switch_on");
  } else if (who.canManage) {
    moves.push("start_new");
  }
  if (state.active !== null && who.canApprove) moves.push("switch_off");
  if (state.rollback !== null && who.canApprove) moves.push("roll_back");
  return moves;
}

/** The text counter: characters used and whether the limit is reached. The server limit is the same number. */
export function instructionLength(text: string): {
  used: number;
  tooLong: boolean;
  empty: boolean;
} {
  return {
    used: text.length,
    tooLong: text.length > INSTRUCTION_MAX,
    empty: text.trim().length === 0,
  };
}
