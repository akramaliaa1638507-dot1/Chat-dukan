import { describe, expect, it } from "vitest";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import type { OutboxEventInput } from "../../../jobs/outbox.js";
import { HttpError } from "../../../problem.js";
import { FakeAssistantRepo } from "../../../test-support/fake-assistant.js";
import { ASSISTANT_MESSAGE_EVENT, assistantMessageEvent } from "./events.js";
import { createAssistantService, mapAssistantDbError } from "./service.js";

const SHOP = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
const OTHER_SHOP = { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
const ME = "11111111-1111-4111-8111-111111111111";
const OWNER = "22222222-2222-4222-8222-222222222222";
const KEY = "33333333-3333-4333-8333-333333333333";

function setup() {
  const repo = new FakeAssistantRepo();
  repo.setAgent(SHOP.id, "active");
  repo.setAgent(OTHER_SHOP.id, "active");
  const events: OutboxEventInput[] = [];
  const txs: string[] = [];
  const q = { query: async () => ({ rows: [] }) } as unknown as Queryable;
  const tx = {
    inShopTx: async (u: string, s: string, fn: (q: Queryable) => Promise<unknown>) => {
      txs.push(`${u}:${s}`);
      return fn(q);
    },
    inUserTx: () => {
      throw new Error("unused");
    },
    inJobTx: () => {
      throw new Error("unused");
    },
    inAgentTx: () => {
      throw new Error("unused");
    },
  } as unknown as TxRunner;
  const svc = createAssistantService({
    tx,
    repo,
    outbox: {
      enqueue: async (_q: Queryable, e: OutboxEventInput) => {
        events.push(e);
        return { id: "e", inserted: true };
      },
    },
  });
  return { svc, repo, events, txs };
}
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "no error";
  } catch (e) {
    return e instanceof HttpError ? `${e.status} ${e.code}` : String(e);
  }
};

describe("assistant service", () => {
  it("sends a message: stores it, writes ONE event for it in the same call, ids only", async () => {
    const { svc, repo, events } = setup();
    const t = await svc.create(ME, SHOP, {});
    const r = await svc.send(ME, SHOP, t.id, { text: "how are sales?", idempotency_key: KEY });
    expect(r.replayed).toBe(false);
    expect(r.message).toMatchObject({ seq: 1, role: "user", text: "how are sales?" });
    expect(repo.messages).toHaveLength(1);
    expect(events).toEqual([assistantMessageEvent(SHOP.id, t.id, r.message.id)]);
    expect(events[0]?.eventType).toBe(ASSISTANT_MESSAGE_EVENT);
    expect(events[0]?.payload).toEqual({ threadId: t.id, messageId: r.message.id });
    expect(events[0]?.threadKey).toBe(`assistant:${t.id}`);
  });
  it("a repeated send of the same key answers with the stored message and writes no second message and no second event", async () => {
    const { svc, repo, events } = setup();
    const t = await svc.create(ME, SHOP, {});
    const a = await svc.send(ME, SHOP, t.id, { text: "hello", idempotency_key: KEY });
    const b = await svc.send(ME, SHOP, t.id, { text: "hello", idempotency_key: KEY });
    expect(b.replayed).toBe(true);
    expect(b.message.id).toBe(a.message.id);
    expect(repo.messages).toHaveLength(1);
    expect(events).toHaveLength(1);
  });
  it("a thread is private: another member of the same shop, even an owner, gets 404 on every call", async () => {
    const { svc } = setup();
    const t = await svc.create(OWNER, SHOP, { title: "mine" });
    const calls = [
      svc.get(ME, SHOP, t.id),
      svc.update(ME, SHOP, t.id, { title: "x" }),
      svc.remove(ME, SHOP, t.id),
      svc.messages(ME, SHOP, t.id, { after_seq: 0, limit: 50 }),
      svc.send(ME, SHOP, t.id, { text: "hi", idempotency_key: KEY }),
    ];
    for (const c of calls) expect(await code(c)).toBe("404 thread_not_found");
    expect((await svc.list(ME, SHOP, {})).threads).toEqual([]);
    expect((await svc.list(OWNER, SHOP, {})).threads).toHaveLength(1);
  });
  it("a thread of one shop is not visible through another shop, for the same person", async () => {
    const { svc } = setup();
    const t = await svc.create(ME, SHOP, {});
    expect(await code(svc.get(ME, OTHER_SHOP, t.id))).toBe("404 thread_not_found");
    expect((await svc.list(ME, OTHER_SHOP, {})).threads).toEqual([]);
  });
  it("every call is one transaction of the verified person and shop", async () => {
    const { svc, txs } = setup();
    await svc.list(ME, SHOP, {});
    await svc.create(ME, SHOP, {});
    expect(txs).toEqual([`${ME}:${SHOP.id}`, `${ME}:${SHOP.id}`]);
  });
  it("without an active assistant: no thread, no message, and the list says it is not available", async () => {
    const { svc, repo, events } = setup();
    const t = await svc.create(ME, SHOP, {});
    repo.setAgent(SHOP.id, "paused");
    expect(await code(svc.create(ME, SHOP, {}))).toBe("409 assistant_unavailable");
    expect(await code(svc.send(ME, SHOP, t.id, { text: "hi", idempotency_key: KEY }))).toBe(
      "409 assistant_unavailable",
    );
    expect(events).toHaveLength(0);
    expect((await svc.list(ME, SHOP, {})).assistant_available).toBe(false);
    repo.agents.delete(SHOP.id);
    expect(await code(svc.create(ME, SHOP, {}))).toBe("409 assistant_unavailable");
  });
  it("an archived thread takes no message; archiving and renaming work; the thread can be deleted with its messages", async () => {
    const { svc, repo } = setup();
    const t = await svc.create(ME, SHOP, {});
    await svc.send(ME, SHOP, t.id, { text: "one", idempotency_key: KEY });
    expect(await svc.update(ME, SHOP, t.id, { status: "archived", title: "old" })).toMatchObject({
      status: "archived",
      title: "old",
      message_count: 1,
    });
    expect(
      await code(
        svc.send(ME, SHOP, t.id, {
          text: "two",
          idempotency_key: "44444444-4444-4444-8444-444444444444",
        }),
      ),
    ).toBe("409 thread_archived");
    await svc.remove(ME, SHOP, t.id);
    expect(repo.messages).toHaveLength(0);
  });
  it("messages come oldest first after a number, with a limit", async () => {
    const { svc, repo } = setup();
    const t = await svc.create(ME, SHOP, {});
    for (const text of ["a", "b", "c"]) repo.seedMessage(SHOP.id, t.id, "user", text);
    expect(
      (await svc.messages(ME, SHOP, t.id, { after_seq: 1, limit: 50 })).messages.map((m) => m.text),
    ).toEqual(["b", "c"]);
    expect(
      (await svc.messages(ME, SHOP, t.id, { after_seq: 0, limit: 2 })).messages.map((m) => m.seq),
    ).toEqual([1, 2]);
  });
  it("database refusals become clear answers", () => {
    const e = (c: string): string => {
      const x = mapAssistantDbError({ code: c });
      return x instanceof HttpError ? `${x.status} ${x.code}` : "raw";
    };
    expect(e("CD033")).toBe("403 forbidden");
    expect(e("CD030")).toBe("403 forbidden");
    expect(e("CD035")).toBe("409 thread_archived");
    expect(e("CD034")).toBe("409 message_conflict");
    expect(e("23514")).toBe("409 thread_full");
    expect(e("CD032")).toBe("404 thread_not_found");
    expect(e("XX000")).toBe("raw");
  });
});
