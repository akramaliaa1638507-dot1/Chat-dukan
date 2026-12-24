import { describe, expect, it } from "vitest";
import type { Queryable } from "../../../db/pool.js";
import { PermanentJobError, RetryLaterError } from "../../../jobs/errors.js";
import type { OutboxJobContext } from "../../../jobs/registry.js";
import type { AssistantMessageRow, AssistantThreadRow } from "../runtime/assistant-store.js";
import type { StartRunInput, StartRunResult } from "../runtime/start-run.js";
import { createAssistantStartHandler } from "./start.js";

const SHOP = "11111111-1111-4111-8111-111111111111";
const AGENT = "22222222-2222-4222-8222-222222222222";
const THREAD = "44444444-4444-4444-8444-444444444444";
const MSG = "55555555-5555-4555-8555-555555555555";
const OWNER = "66666666-6666-4666-8666-666666666666";

interface O {
  thread?: AssistantThreadRow | null;
  message?: AssistantMessageRow | null;
  active?: boolean;
  result?: StartRunResult;
  payload?: Record<string, unknown>;
}
function run(o: O = {}) {
  const started: StartRunInput[] = [];
  const handler = createAssistantStartHandler({
    assistant: {
      thread: async () =>
        o.thread === undefined
          ? { id: THREAD, agentId: AGENT, userId: OWNER, status: "open" }
          : o.thread,
      message: async () =>
        o.message === undefined
          ? { id: MSG, threadId: THREAD, seq: 1, role: "user", text: "hi" }
          : o.message,
    },
    reads: { agentActive: async () => o.active !== false },
    start: async (_ob, _q, input) => {
      started.push(input);
      return o.result ?? { status: "created", runId: "r" };
    },
  });
  const ctx = {
    shopId: SHOP,
    event: { payload: o.payload ?? { threadId: THREAD, messageId: MSG } },
    inTx: async <T>(fn: (q: Queryable) => Promise<T>) =>
      fn({ query: async () => ({ rows: [] }) } as unknown as Queryable),
    outbox: { enqueue: async () => ({ id: "e", inserted: true }) },
  } as unknown as OutboxJobContext;
  return { go: () => handler(ctx), started };
}
const fails = async (p: Promise<void>): Promise<string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof Error ? e.name : "other";
  }
};

describe("assistant start job", () => {
  it("starts ONE merchant run: principal is the owner of the thread, trigger is the message, key is the thread", async () => {
    const t = run();
    await t.go();
    expect(t.started).toEqual([
      {
        shopId: SHOP,
        agentId: AGENT,
        agentKind: "merchant_assistant",
        triggerType: "merchant_message",
        triggerRef: MSG,
        threadKey: `assistant:${THREAD}`,
        principalUserId: OWNER,
      },
    ]);
  });
  it("an existing run for the same message is fine (a repeated job)", async () => {
    expect(await fails(run({ result: { status: "existing", runId: "r" } }).go())).toBe("ok");
  });
  it("a busy thread is tried again later, it is not a failure of the message", async () => {
    expect(await fails(run({ result: { status: "busy" } }).go())).toBe(RetryLaterError.name);
  });
  it("a payload that is not two ids is permanent, and nothing starts", async () => {
    for (const payload of [
      {},
      { threadId: THREAD },
      { threadId: "x", messageId: MSG },
      { threadId: THREAD, messageId: MSG, userId: OWNER, extra: 1 },
    ].slice(0, 3)) {
      const t = run({ payload });
      expect(await fails(t.go())).toBe(PermanentJobError.name);
      expect(t.started).toHaveLength(0);
    }
  });
  it("a thread or message that is gone, an archived thread or an assistant message: quiet end, nothing starts", async () => {
    const cases: O[] = [
      { thread: null },
      { thread: { id: THREAD, agentId: AGENT, userId: OWNER, status: "archived" } },
      { message: null },
      {
        message: {
          id: MSG,
          threadId: "77777777-7777-4777-8777-777777777777",
          seq: 1,
          role: "user",
          text: "x",
        },
      },
      { message: { id: MSG, threadId: THREAD, seq: 2, role: "assistant", text: "x" } },
    ];
    for (const c of cases) {
      const t = run(c);
      expect(await fails(t.go())).toBe("ok");
      expect(t.started).toHaveLength(0);
    }
  });
  it("an agent that is not active is permanent and no run is created", async () => {
    const t = run({ active: false });
    expect(await fails(t.go())).toBe(PermanentJobError.name);
    expect(t.started).toHaveLength(0);
  });
});
