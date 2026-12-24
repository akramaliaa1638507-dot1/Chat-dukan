import { describe, expect, it } from "vitest";
import {
  canMovePrompt,
  evalRunPassesGate,
  PROMPT_STATUSES,
  PROMPT_TRANSITIONS,
  promptTextIsEditable,
  scoreMilli,
} from "./prompts.js";

describe("prompt states", () => {
  it("lists every state once and every move goes between known states", () => {
    expect(new Set(PROMPT_STATUSES).size).toBe(PROMPT_STATUSES.length);
    for (const from of PROMPT_STATUSES)
      for (const to of PROMPT_TRANSITIONS[from]) expect(PROMPT_STATUSES).toContain(to);
    expect(Object.keys(PROMPT_TRANSITIONS).sort()).toEqual([...PROMPT_STATUSES].sort());
  });

  it("the normal road goes draft, evaluating, approved, active", () => {
    expect(canMovePrompt("draft", "evaluating")).toBe(true);
    expect(canMovePrompt("evaluating", "approved")).toBe(true);
    expect(canMovePrompt("approved", "active")).toBe(true);
  });

  it("no shortcut: a draft cannot be approved or activated, an evaluating version cannot go live", () => {
    expect(canMovePrompt("draft", "approved")).toBe(false);
    expect(canMovePrompt("draft", "active")).toBe(false);
    expect(canMovePrompt("evaluating", "active")).toBe(false);
    expect(canMovePrompt("draft", "retired")).toBe(false);
  });

  it("rollback is retired to active; an active version cannot go back to approved or draft", () => {
    expect(canMovePrompt("retired", "active")).toBe(true);
    expect(canMovePrompt("active", "approved")).toBe(false);
    expect(canMovePrompt("active", "draft")).toBe(false);
    expect(canMovePrompt("retired", "draft")).toBe(false);
  });

  it("only a draft is editable", () => {
    expect(PROMPT_STATUSES.filter(promptTextIsEditable)).toEqual(["draft"]);
  });
});

describe("evaluation gate", () => {
  const version = { id: "v1", contentHash: "a".repeat(64) };
  it("passes only for a passed run of the same version and the same text", () => {
    expect(
      evalRunPassesGate(
        { promptVersionId: "v1", contentHash: version.contentHash, outcome: "passed" },
        version,
      ),
    ).toBe(true);
    expect(
      evalRunPassesGate(
        { promptVersionId: "v1", contentHash: version.contentHash, outcome: "failed" },
        version,
      ),
    ).toBe(false);
    expect(
      evalRunPassesGate(
        { promptVersionId: "v1", contentHash: version.contentHash, outcome: "pending" },
        version,
      ),
    ).toBe(false);
    expect(
      evalRunPassesGate(
        { promptVersionId: "v2", contentHash: version.contentHash, outcome: "passed" },
        version,
      ),
    ).toBe(false);
    expect(
      evalRunPassesGate(
        { promptVersionId: "v1", contentHash: "b".repeat(64), outcome: "passed" },
        version,
      ),
    ).toBe(false);
  });
});

describe("scoreMilli", () => {
  it("is thousandths, rounded down", () => {
    expect(scoreMilli(19, 20)).toBe(950);
    expect(scoreMilli(1, 3)).toBe(333);
    expect(scoreMilli(2, 3)).toBe(666);
    expect(scoreMilli(20, 20)).toBe(1000);
  });
  it("gives 0 for nonsense instead of a pass", () => {
    expect(scoreMilli(1, 0)).toBe(0);
    expect(scoreMilli(5, 4)).toBe(0);
    expect(scoreMilli(-1, 4)).toBe(0);
    expect(scoreMilli(1.5, 4)).toBe(0);
  });
});
