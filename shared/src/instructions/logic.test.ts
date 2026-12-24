import { describe, expect, it } from "vitest";
import {
  INSTRUCTION_BOX,
  INSTRUCTION_MAX,
  instructionBoxState,
  instructionLength,
  instructionMoves,
} from "./logic.js";
import type { PromptVersionSummary } from "../schemas/prompts.js";

const v = (
  version: number,
  status: PromptVersionSummary["status"],
  over: Partial<PromptVersionSummary> = {},
): PromptVersionSummary => ({
  id: `00000000-0000-4000-8000-${String(version).padStart(12, "0")}`,
  task: INSTRUCTION_BOX.task,
  agent_kind: INSTRUCTION_BOX.agentKind,
  version,
  status,
  output_schema_key: INSTRUCTION_BOX.outputSchemaKey,
  content_hash: "h",
  created_at: "2026-11-22T00:00:00Z",
  approved_at: null,
  activated_at: null,
  retired_at: null,
  retired_reason: null,
  previous_version_id: null,
  ...over,
});
const owner = { canManage: true, canApprove: true };
const staff = { canManage: true, canApprove: false };
const viewer = { canManage: false, canApprove: false };

describe("instructionBoxState", () => {
  it("picks the active, the newest working and no rollback while something is active", () => {
    const s = instructionBoxState([
      v(1, "retired", { approved_at: "x" }),
      v(2, "active"),
      v(3, "draft"),
    ]);
    expect(s.active?.version).toBe(2);
    expect(s.working?.version).toBe(3);
    expect(s.rollback).toBe(null);
  });
  it("offers the newest approved-once retired version as rollback only when nothing is active", () => {
    const s = instructionBoxState([
      v(1, "retired", { approved_at: "x" }),
      v(2, "retired", { approved_at: "y" }),
      v(3, "retired"),
    ]);
    expect(s.active).toBe(null);
    expect(s.rollback?.version).toBe(2);
  });
  it("ignores prompts of other tasks and other agents", () => {
    const s = instructionBoxState([
      v(1, "active", { task: "intent_extraction" }),
      v(2, "active", { agent_kind: "merchant_assistant" }),
    ]);
    expect(s.active).toBe(null);
  });
});

describe("instructionMoves", () => {
  const none = { active: null, working: null, rollback: null };
  it("nothing yet: start new, only for someone who may manage", () => {
    expect(instructionMoves(none, owner, null)).toEqual(["start_new"]);
    expect(instructionMoves(none, viewer, null)).toEqual([]);
  });
  it("a draft: save and send for check; a viewer gets nothing", () => {
    const s = { ...none, working: v(1, "draft") };
    expect(instructionMoves(s, staff, null)).toEqual(["save", "send_for_check"]);
    expect(instructionMoves(s, viewer, null)).toEqual([]);
  });
  it("evaluating: back to editing; approve only after a passed check and only with ai.approve", () => {
    const s = { ...none, working: v(1, "evaluating") };
    expect(instructionMoves(s, staff, "passed")).toEqual(["back_to_editing"]);
    expect(instructionMoves(s, owner, "pending")).toEqual(["back_to_editing"]);
    expect(instructionMoves(s, owner, "failed")).toEqual(["back_to_editing"]);
    expect(instructionMoves(s, owner, "passed")).toEqual(["back_to_editing", "approve"]);
  });
  it("approved: switch on needs ai.approve", () => {
    const s = { ...none, working: v(1, "approved") };
    expect(instructionMoves(s, owner, "passed")).toEqual(["switch_on"]);
    expect(instructionMoves(s, staff, "passed")).toEqual([]);
  });
  it("active and nothing in work: switch off and start a new version", () => {
    const s = { ...none, active: v(1, "active") };
    expect(instructionMoves(s, owner, null)).toEqual(["start_new", "switch_off"]);
    expect(instructionMoves(s, staff, null)).toEqual(["start_new"]);
  });
  it("active with a draft in work: no second new version", () => {
    const s = { ...none, active: v(1, "active"), working: v(2, "draft") };
    expect(instructionMoves(s, owner, null)).toEqual(["save", "send_for_check", "switch_off"]);
  });
  it("rollback appears for an approver", () => {
    const s = { ...none, rollback: v(1, "retired", { approved_at: "x" }) };
    expect(instructionMoves(s, owner, null)).toEqual(["start_new", "roll_back"]);
    expect(instructionMoves(s, staff, null)).toEqual(["start_new"]);
  });
});

describe("instructionLength", () => {
  it("counts and flags empty and too long", () => {
    expect(instructionLength("   ")).toEqual({ used: 3, tooLong: false, empty: true });
    expect(instructionLength("a".repeat(INSTRUCTION_MAX + 1)).tooLong).toBe(true);
    expect(instructionLength("a".repeat(INSTRUCTION_MAX)).tooLong).toBe(false);
  });
});
