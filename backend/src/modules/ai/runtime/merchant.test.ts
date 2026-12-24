import { describe, expect, it } from "vitest";
import type { Queryable } from "../../../db/pool.js";
import type { OutboxJobContext } from "../../../jobs/registry.js";
import { pgAssistantStore } from "./assistant-store.js";
import type { AssistantMessageRow, AssistantStore, AssistantThreadRow } from "./assistant-store.js";
import { MERCHANT_FAILED_TEXT, createMerchantFinisher } from "./merchant-finish.js";
import {
  MERCHANT_EARLIER_CHARS,
  MERCHANT_EARLIER_MESSAGES,
  MERCHANT_RULES,
  assistantThreadKey,
  createMerchantPrepare,
  earlierAssistantLines,
  threadIdOf,
} from "./merchant-prepare.js";
import type { RunRow } from "./run-store.js";
import type { RunResult } from "./types.js";

// Phase 33B-1: what a merchant assistant run starts from, and what happens when it ends.
const SHOP = "11111111-1111-4111-8111-111111111111";
const AGENT = "22222222-2222-4222-8222-222222222222";
const RUN = "33333333-3333-4333-8333-333333333333";
const THREAD = "44444444-4444-4444-8444-444444444444";
const MSG = "55555555-5555-4555-8555-555555555555";
const USER = "66666666-6666-4666-8666-666666666666";
const OTHER_USER = "77777777-7777-4777-8777-777777777777";
const C = {
  steps: 1,
  toolCalls: 0,
  toolAttempts: 0,
  inputTokens: 0,
  outputTokens: 0,
  costMicros: 0,
};
const run = (over: Partial<RunRow> = {}): RunRow => ({
  id: RUN,
  agentId: AGENT,
  shopId: SHOP,
  agentKind: "merchant_assistant",
  agentStatus: "active",
  principalUserId: USER,
  status: "running",
  triggerType: "merchant_message",
  triggerRef: MSG,
  threadKey: assistantThreadKey(THREAD),
  counters: C,
  attempts: 1,
  ...over,
});
const ctx = {
  shopId: SHOP,
  inTx: async <T>(fn: (q: Queryable) => Promise<T>) =>
    fn({ query: async () => ({ rows: [] }) } as unknown as Queryable),
} as unknown as OutboxJobContext;
const msg = (over: Partial<AssistantMessageRow> = {}): AssistantMessageRow => ({
  id: MSG,
  threadId: THREAD,
  seq: 3,
  role: "user",
  text: "  how did we sell this week?  ",
  ...over,
});
const thread = (over: Partial<AssistantThreadRow> = {}): AssistantThreadRow => ({
  id: THREAD,
  agentId: AGENT,
  userId: USER,
  status: "open",
  ...over,
});
const ok = (final = "You sold 42 orders."): RunResult => ({
  ...C,
  status: "succeeded",
  endReason: "completed",
  final,
  needsHuman: false,
});
const stopped = (): RunResult => ({
  ...C,
  status: "stopped",
  endReason: "max_steps",
  final: null,
  needsHuman: true,
});

interface Opts {
  thread?: AssistantThreadRow | null;
  message?: AssistantMessageRow | null;
  perms?: string[] | null;
  earlier?: AssistantMessageRow[];
  answered?: boolean;
}
function store(o: Opts = {}) {
  const asked: { fn: string; args: unknown[] }[] = [];
  const appended: { threadId: string; runId: string; text: string }[] = [];
  const s: AssistantStore = {
    thread: async (_q, shop, id) => {
      asked.push({ fn: "thread", args: [shop, id] });
      return o.thread === undefined ? thread() : o.thread;
    },
    message: async (_q, shop, id) => {
      asked.push({ fn: "message", args: [shop, id] });
      return o.message === undefined ? msg() : o.message;
    },
    earlier: async (_q, shop, id, before, limit) => {
      asked.push({ fn: "earlier", args: [shop, id, before, limit] });
      return o.earlier ?? [];
    },
    permissions: async (_q, shop, user) => {
      asked.push({ fn: "permissions", args: [shop, user] });
      return o.perms === undefined ? ["ai.use", "orders.read"] : o.perms;
    },
    answered: async () => o.answered === true,
    append: async (_q, _shop, input) => {
      appended.push(input);
    },
  };
  return { s, asked, appended };
}
const row = (seq: number, role: "user" | "assistant", text: string): AssistantMessageRow => ({
  id: `m${seq}`,
  threadId: THREAD,
  seq,
  role,
  text,
});

describe("thread key", () => {
  it("round trips and refuses anything else", () => {
    expect(threadIdOf(assistantThreadKey(THREAD))).toBe(THREAD);
    for (const k of [
      null,
      "",
      `conversation:${THREAD}`,
      `assistant:${THREAD}x`,
      "assistant:not-a-uuid",
    ])
      expect(threadIdOf(k)).toBeNull();
  });
});

describe("createMerchantPrepare", () => {
  it("gives a HUMAN principal with the permissions read now, and the rules, the earlier messages and the words of the person as history", async () => {
    const t = store({ earlier: [row(2, "assistant", "Sales are up."), row(1, "user", "hello")] });
    const r = await createMerchantPrepare({ assistant: t.s })(ctx, run());
    expect(r?.principal).toEqual({ kind: "human", permissions: ["ai.use", "orders.read"] });
    expect(r?.history).toEqual([
      { role: "system", text: MERCHANT_RULES },
      { role: "user", text: "hello" },
      { role: "assistant", text: "Sales are up." },
      { role: "user", text: "how did we sell this week?" },
    ]);
    expect(t.asked.find((a) => a.fn === "permissions")?.args).toEqual([SHOP, USER]);
    expect(t.asked.find((a) => a.fn === "earlier")?.args).toEqual([
      SHOP,
      THREAD,
      3,
      MERCHANT_EARLIER_MESSAGES,
    ]);
  });
  it("gives null for everything that does not fit, before any permission is trusted", async () => {
    const cases: [string, Opts, Partial<RunRow>][] = [
      ["a run of another kind", {}, { agentKind: "customer_chat" }],
      ["another trigger", {}, { triggerType: "customer_message" }],
      ["no thread key", {}, { threadKey: null }],
      ["a customer style key", {}, { threadKey: `conversation:${THREAD}` }],
      ["no message id", {}, { triggerRef: null }],
      ["a message id that is not an id", {}, { triggerRef: "msg-1" }],
      ["no principal", {}, { principalUserId: null }],
      ["no thread", { thread: null }, {}],
      ["an archived thread", { thread: thread({ status: "archived" }) }, {}],
      [
        "a thread of another agent",
        { thread: thread({ agentId: "88888888-8888-4888-8888-888888888888" }) },
        {},
      ],
      ["a thread of another person", { thread: thread({ userId: OTHER_USER }) }, {}],
      ["no message", { message: null }, {}],
      [
        "a message of another thread",
        { message: msg({ threadId: "99999999-9999-4999-8999-999999999999" }) },
        {},
      ],
      ["an answer instead of a user message", { message: msg({ role: "assistant" }) }, {}],
      ["an empty message", { message: msg({ text: "   " }) }, {}],
      ["a person who is not an active member", { perms: null }, {}],
      ["a member without ai.use", { perms: ["orders.read"] }, {}],
    ];
    for (const [name, o, over] of cases)
      expect([
        name,
        await createMerchantPrepare({ assistant: store(o).s })(ctx, run(over)),
      ]).toEqual([name, null]);
  });
  it("the run's principal must be the owner of the thread: a forged principal on a run of someone else's thread gives null and no permission is read", async () => {
    const t = store({ thread: thread({ userId: OTHER_USER }) });
    expect(
      await createMerchantPrepare({ assistant: t.s })(ctx, run({ principalUserId: USER })),
    ).toBeNull();
    expect(t.asked.some((a) => a.fn === "permissions")).toBe(false);
  });
  it("earlier lines: oldest first, at most the window, a long one is cut, never a system line", () => {
    const rows = Array.from({ length: MERCHANT_EARLIER_MESSAGES + 4 }, (_, i) =>
      row(
        MERCHANT_EARLIER_MESSAGES + 4 - i,
        i % 2 === 0 ? "assistant" : "user",
        i === 0 ? "x".repeat(MERCHANT_EARLIER_CHARS + 50) : `t${i}`,
      ),
    );
    const lines = earlierAssistantLines(rows);
    expect(lines).toHaveLength(MERCHANT_EARLIER_MESSAGES);
    expect(lines.every((l) => l.role === "user" || l.role === "assistant")).toBe(true);
    expect(lines[lines.length - 1]!.text.endsWith(" [cut]")).toBe(true);
    expect(lines[0]!.text).toBe(`t${MERCHANT_EARLIER_MESSAGES - 1}`);
  });
});

describe("createMerchantFinisher", () => {
  it("stores a checked final text as the answer of this run", async () => {
    const t = store();
    await createMerchantFinisher({ assistant: t.s })(
      { query: async () => ({ rows: [] }) } as unknown as Queryable,
      run(),
      ok(),
      ctx,
    );
    expect(t.appended).toEqual([{ threadId: THREAD, runId: RUN, text: "You sold 42 orders." }]);
  });
  it("stores the safe fixed text on any other end, in Urdu when the person wrote Urdu script", async () => {
    const en = store();
    await createMerchantFinisher({ assistant: en.s })(
      { query: async () => ({ rows: [] }) } as unknown as Queryable,
      run(),
      stopped(),
      ctx,
    );
    expect(en.appended[0]!.text).toBe(MERCHANT_FAILED_TEXT.en);
    const ur = store({ message: msg({ text: "اس ہفتے کی سیل کیا رہی؟" }) });
    await createMerchantFinisher({ assistant: ur.s })(
      { query: async () => ({ rows: [] }) } as unknown as Queryable,
      run(),
      { ...ok(), status: "failed", endReason: "model_error", final: null },
      ctx,
    );
    expect(ur.appended[0]!.text).toBe(MERCHANT_FAILED_TEXT.ur_script);
  });
  it("an empty final text is a failure; a very long one is cut to what the table accepts", async () => {
    const a = store();
    await createMerchantFinisher({ assistant: a.s })(
      { query: async () => ({ rows: [] }) } as unknown as Queryable,
      run(),
      ok("   "),
      ctx,
    );
    expect(a.appended[0]!.text).toBe(MERCHANT_FAILED_TEXT.en);
    const b = store();
    await createMerchantFinisher({ assistant: b.s })(
      { query: async () => ({ rows: [] }) } as unknown as Queryable,
      run(),
      ok("y".repeat(9000)),
      ctx,
    );
    expect(b.appended[0]!.text.length).toBeLessThanOrEqual(4000);
  });
  it("writes nothing when the run is not a merchant run of a thread message, the thread is gone, archived or another agent's, or the run already answered", async () => {
    const cases: [string, Opts, Partial<RunRow>][] = [
      ["customer run", {}, { agentKind: "customer_chat" }],
      ["other trigger", {}, { triggerType: "schedule" }],
      ["no thread key", {}, { threadKey: null }],
      ["no message id", {}, { triggerRef: null }],
      ["no thread", { thread: null }, {}],
      ["archived", { thread: thread({ status: "archived" }) }, {}],
      [
        "another agent",
        { thread: thread({ agentId: "88888888-8888-4888-8888-888888888888" }) },
        {},
      ],
      ["no message", { message: null }, {}],
      [
        "message of another thread",
        { message: msg({ threadId: "99999999-9999-4999-8999-999999999999" }) },
        {},
      ],
      ["an answer row", { message: msg({ role: "assistant" }) }, {}],
      ["already answered", { answered: true }, {}],
    ];
    for (const [name, o, over] of cases) {
      const t = store(o);
      await createMerchantFinisher({ assistant: t.s })(
        { query: async () => ({ rows: [] }) } as unknown as Queryable,
        run(over),
        ok(),
        ctx,
      );
      expect([name, t.appended.length]).toEqual([name, 0]);
    }
  });
});

describe("pgAssistantStore", () => {
  function fakeQ(rows: unknown[] = []) {
    const calls: { text: string; values: unknown[] | undefined }[] = [];
    const q: Queryable = {
      query: async (text: string, values?: unknown[]) => {
        calls.push({ text, values });
        return { rows: rows as never[], rowCount: rows.length };
      },
    };
    return { q, calls };
  }
  it("every statement names the shop and the ids as parameters, and nothing updates or deletes", async () => {
    const t = fakeQ([{ id: THREAD, agent_id: AGENT, user_id: USER, status: "open" }]);
    expect(await pgAssistantStore.thread(t.q, SHOP, THREAD)).toEqual({
      id: THREAD,
      agentId: AGENT,
      userId: USER,
      status: "open",
    });
    expect(t.calls[0]!.values).toEqual([THREAD, SHOP]);
    const m = fakeQ([{ id: MSG, thread_id: THREAD, seq: "3", role: "user", text: "hi" }]);
    expect(await pgAssistantStore.message(m.q, SHOP, MSG)).toEqual({
      id: MSG,
      threadId: THREAD,
      seq: 3,
      role: "user",
      text: "hi",
    });
    expect(m.calls[0]!.values).toEqual([MSG, SHOP]);
    const e = fakeQ([]);
    await pgAssistantStore.earlier(e.q, SHOP, THREAD, 3, 10);
    expect(e.calls[0]!.values).toEqual([THREAD, SHOP, 3, 10]);
    expect(e.calls[0]!.text).toMatch(/order by seq desc limit \$4/);
    const a = fakeQ([]);
    await pgAssistantStore.append(a.q, SHOP, { threadId: THREAD, runId: RUN, text: "ok" });
    expect(a.calls[0]!.values).toEqual([THREAD, SHOP, "ok", RUN]);
    expect(a.calls[0]!.text).toMatch(/coalesce\(max\(m\.seq\), 0\) \+ 1, 'assistant'/);
    for (const c of [...t.calls, ...m.calls, ...e.calls, ...a.calls])
      expect(c.text).not.toMatch(/\b(update|delete)\b/i);
  });
  it("gives null for no row, reads permissions through the helper function, and throws on an odd row", async () => {
    expect(await pgAssistantStore.thread(fakeQ([]).q, SHOP, THREAD)).toBeNull();
    expect(await pgAssistantStore.message(fakeQ([]).q, SHOP, MSG)).toBeNull();
    const p = fakeQ([{ perms: ["ai.use"] }]);
    expect(await pgAssistantStore.permissions(p.q, SHOP, USER)).toEqual(["ai.use"]);
    expect(p.calls[0]!.text).toContain("private.member_permissions($1, $2)");
    expect(p.calls[0]!.values).toEqual([SHOP, USER]);
    expect(await pgAssistantStore.permissions(fakeQ([{ perms: null }]).q, SHOP, USER)).toBeNull();
    await expect(
      pgAssistantStore.thread(fakeQ([{ id: THREAD }]).q, SHOP, THREAD),
    ).rejects.toBeDefined();
    expect(await pgAssistantStore.answered(fakeQ([{ one: 1 }]).q, SHOP, THREAD, RUN)).toBe(true);
    expect(await pgAssistantStore.answered(fakeQ([]).q, SHOP, THREAD, RUN)).toBe(false);
  });
});
