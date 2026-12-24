import { describe, expect, it } from "vitest";
import type { Queryable } from "../../../db/pool.js";
import { ToolFailure } from "./executor.js";
import {
  NOTE_ADD_LIMITS,
  createConversationNoteTools,
  noteFailure,
  registerConversationNoteTools,
} from "./conversation-notes.js";
import type { ConversationNotesRepo } from "./conversation-notes.js";
import { ToolRegistry } from "./registry.js";

// Phase 134: the internal note tool with an in-memory stand-in for the database function of migration 54 (its rules are tested in supabase/tests/ai_notes.sql, not run yet).
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV = "dddddddd-dddd-4ddd-8ddd-dddddddddd01";
const q = { query: async () => ({ rows: [] as never[], rowCount: 0 }) } as Queryable;
const ctx = (limits: Record<string, unknown> = { max_notes_per_day: 5 }) => ({
  q,
  shopId: SHOP,
  agentId: "agent-1",
  runId: "run-1",
  callIndex: 1,
  effectKey: "run-1:1",
  limits,
});

function make(opts: { fail?: unknown } = {}) {
  const calls: Parameters<ConversationNotesRepo["add"]>[1][] = [];
  const repo: ConversationNotesRepo = {
    add: async (_q, i) => {
      calls.push(i);
      if (opts.fail) throw opts.fail;
      return { noteId: "note-1", created: true };
    },
  };
  return { tool: createConversationNoteTools({ repo })[0]!, calls };
}
const run = (
  t: ReturnType<typeof make>["tool"],
  input: unknown,
  limits?: Record<string, unknown>,
) => (t.execute as NonNullable<typeof t.execute>)(ctx(limits), input);
const reason = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof ToolFailure ? e.message : "other";
  }
};

describe("conversation.note_add", () => {
  it("is a bounded write that needs conversations.read and the limit max_notes_per_day", () => {
    const { tool } = make();
    expect(tool).toMatchObject({
      key: "conversation.note_add",
      riskClass: "bounded_write",
      requiredPermission: "conversations.read",
      scope: "shop",
      idempotency: "run_and_call_index",
    });
    expect([...tool.limits]).toEqual([...NOTE_ADD_LIMITS]);
    expect([...NOTE_ADD_LIMITS]).toEqual(["max_notes_per_day"]);
  });
  it("passes the conversation, the text, the cap of the grant and the agent and run of the call; nothing else comes from the model", async () => {
    const { tool, calls } = make();
    expect(
      await run(tool, { conversation_id: CONV, text: "  Asked twice about delivery.  " }),
    ).toEqual({ note_id: "note-1", created: true });
    expect(calls).toEqual([
      {
        conversationId: CONV,
        text: "Asked twice about delivery.",
        maxPerDay: 5,
        agentId: "agent-1",
        runId: "run-1",
      },
    ]);
  });
  it("refuses a missing or bad limit before anything is written", async () => {
    const { tool, calls } = make();
    for (const l of [
      {},
      { max_notes_per_day: 0 },
      { max_notes_per_day: 1.5 },
      { max_notes_per_day: "5" },
    ])
      expect(
        await reason(run(tool, { conversation_id: CONV, text: "x" }, l)),
        JSON.stringify(l),
      ).toBe("limit_not_set");
    expect(calls).toHaveLength(0);
  });
  it("refuses a bad input: no text, a long text, an extra field such as a shop or a customer", async () => {
    const { tool, calls } = make();
    for (const bad of [
      { conversation_id: CONV },
      { conversation_id: CONV, text: "   " },
      { conversation_id: CONV, text: "x".repeat(1001) },
      { conversation_id: "nope", text: "x" },
      { conversation_id: CONV, text: "x", shop_id: SHOP },
      { conversation_id: CONV, text: "x", send_to_customer: true },
    ]) {
      expect(await reason(run(tool, bad)), JSON.stringify(bad)).toBe("other");
    }
    expect(calls).toHaveLength(0);
  });
  it("turns the refusals of the database into short readable reasons", async () => {
    for (const [code, why] of [
      ["P0002", "conversation_not_found"],
      ["CD137", "agent_or_run_not_of_shop"],
      ["CD138", "daily_limit"],
      ["22023", "limit_not_set"],
      ["23514", "invalid_note"],
    ] as const) {
      const { tool } = make({ fail: Object.assign(new Error("db"), { code }) });
      expect(await reason(run(tool, { conversation_id: CONV, text: "x" })), code).toBe(why);
    }
    const boom = new Error("boom");
    expect(noteFailure(boom)).toBe(boom);
  });
  it("is registered once by the worker call", () => {
    const registry = new ToolRegistry();
    registerConversationNoteTools(registry, { add: async () => ({ noteId: "n", created: true }) });
    expect(registry.get("conversation.note_add")?.riskClass).toBe("bounded_write");
  });
});
