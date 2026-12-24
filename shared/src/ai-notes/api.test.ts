import { describe, expect, it } from "vitest";
import { aiNoteSchema, listAiNotesQuerySchema, listAiNotesResponseSchema } from "./api.js";

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
describe("assistant notes contract (phase 136)", () => {
  it("the query is a conversation id and a page size from 1 to 100 (default 50), nothing else", () => {
    expect(listAiNotesQuerySchema.parse({ conversation_id: ID })).toEqual({
      conversation_id: ID,
      limit: 50,
    });
    expect(listAiNotesQuerySchema.parse({ conversation_id: ID, limit: "20" }).limit).toBe(20);
    for (const bad of [
      {},
      { conversation_id: "x" },
      { conversation_id: ID, limit: 0 },
      { conversation_id: ID, limit: 101 },
      { conversation_id: ID, shop_id: ID },
      { conversation_id: ID, agent_id: ID },
    ]) {
      expect(listAiNotesQuerySchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
  it("a note has an id, its conversation, the text and a time; no agent, no run, no shop", () => {
    const ok = {
      id: ID,
      conversation_id: ID,
      kind: "note",
      text: "Prefers Urdu.",
      created_at: "2026-12-17T10:00:00.000Z",
    };
    expect(aiNoteSchema.safeParse(ok).success).toBe(true);
    expect(listAiNotesResponseSchema.safeParse({ notes: [ok] }).success).toBe(true);
    expect(aiNoteSchema.safeParse({ ...ok, text: "" }).success).toBe(false);
    expect(aiNoteSchema.safeParse({ ...ok, kind: "handoff" }).success).toBe(true);
    expect(aiNoteSchema.safeParse({ ...ok, kind: "other" }).success).toBe(false);
    expect(Object.keys(aiNoteSchema.shape).sort()).toEqual([
      "conversation_id",
      "created_at",
      "id",
      "kind",
      "text",
    ]);
  });
});
