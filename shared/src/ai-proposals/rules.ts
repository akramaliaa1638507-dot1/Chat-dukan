import type { ProposalItem } from "../schemas/ai-proposals.js";

/**
 * Rules of the approval inbox that both screens (web, phase 87; phone, phase 88) share, so they cannot drift apart. Plain functions, no React.
 * The server and the database decide every real question again (who may approve, the state, the time): these only decide what a screen shows.
 */

/** Failure codes a person can be told about in words. Any other code is shown with the generic text, never the raw code. */
export const KNOWN_FAILURE_REASONS = [
  "tool_unavailable",
  "input_invalid",
  "approver_unknown",
  "approver_lost_permission",
  "agent_unavailable",
  "execution_lost",
] as const;

export const PROPOSAL_INPUT_MAX_LINES = 20;
export const PROPOSAL_INPUT_MAX_VALUE = 200;

/** A proposal that is still waiting AND can still be decided: `proposed` and not past its time. */
export const isWaiting = (p: ProposalItem): boolean => p.status === "proposed" && !p.expired;

/** Waiting ones, the soonest to run out first; everything else (decided, run, failed, expired) as history, the newest first. */
export function splitProposals(items: readonly ProposalItem[]): {
  waiting: ProposalItem[];
  history: ProposalItem[];
} {
  const waiting = items.filter(isWaiting).sort((a, b) => a.expires_at.localeCompare(b.expires_at));
  const history = items
    .filter((p) => !isWaiting(p))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  return { waiting, history };
}

/** Deciding needs `ai.approve`. The server checks again, and for approving it also checks the permission of the action itself. */
export const canDecideProposals = (permissions: readonly string[]): boolean =>
  permissions.includes("ai.approve");

/** The reason code of a failed proposal as a text key part: a known code, or "other". */
export const failureReasonKey = (
  reason: string | null,
): (typeof KNOWN_FAILURE_REASONS)[number] | "other" =>
  (KNOWN_FAILURE_REASONS as readonly string[]).includes(reason ?? "")
    ? (reason as (typeof KNOWN_FAILURE_REASONS)[number])
    : "other";

/**
 * The input a person approves, as plain lines of text. The input holds ids, enum values and numbers only (33C-2), but a screen still shows
 * every value as TEXT, cut to a safe length, and never more than a few lines.
 */
export function inputLines(
  input: Readonly<Record<string, unknown>>,
): { name: string; value: string }[] {
  return Object.entries(input)
    .slice(0, PROPOSAL_INPUT_MAX_LINES)
    .map(([name, v]) => {
      const raw = typeof v === "string" ? v : ((JSON.stringify(v) as string | undefined) ?? "");
      return {
        name,
        value:
          raw.length > PROPOSAL_INPUT_MAX_VALUE
            ? `${raw.slice(0, PROPOSAL_INPUT_MAX_VALUE)}...`
            : raw,
      };
    });
}
