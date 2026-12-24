import { describe, expect, it } from "vitest";
import { PermanentJobError, RetryLaterError } from "./errors.js";
import { enqueueAgentRun } from "./agent-run.js";
import type { OutboxHandlerEntry } from "./registry.js";
import { QUEUES } from "./catalog.js";
import { createJobRuntime } from "./runtime.js";
import { ACC_A, SHOP_A, SHOP_B, makeJobEnv } from "../test-support/job-harness.js";

const def = (name: string) => QUEUES.find((q) => q.name === name)!;
const RUN_ID = "11111111-1111-4111-8111-111111111111";
const AGENT = "22222222-2222-4222-8222-222222222222";

async function run(t: ReturnType<typeof makeJobEnv>): Promise<Error[]> {
  await t.runtime.start();
  await t.dispatcher.dispatchOnce();
  return t.queue.drain();
}

describe("start", () => {
  it("creates every queue, starts workers, schedules every cron task once, and a stop reaches the queue", async () => {
    const t = makeJobEnv();
    await t.runtime.start();
    expect(t.queue.started).toBe(true);
    for (const q of QUEUES) {
      expect(t.queue.queues.has(q.name)).toBe(true);
      expect(t.queue.workers.get(q.name)?.concurrency).toBe(q.concurrency);
      if (q.source === "schedule") expect(t.queue.schedules.get(q.name)).toBe(q.cron);
      else expect(t.queue.schedules.has(q.name)).toBe(false);
    }
    await t.runtime.stop();
    expect(t.queue.stopped).toBe(true);
  });
  it("refuses to start when a scheduled queue has no task", () => {
    const t = makeJobEnv();
    expect(() => makeJobEnvWithoutTask(t)).toThrow(/no maintenance task/);
  });
});

function makeJobEnvWithoutTask(t: ReturnType<typeof makeJobEnv>) {
  return createJobRuntime({
    tx: t.env.tx,
    queue: t.queue,
    outbox: t.outbox,
    inbox: t.inbox,
    outboxHandlers: t.handlers,
    webhookHandlers: { get: () => undefined, keys: () => [] },
    maintenance: {},
    logger: t.logger,
    aiBlocked: () => false,
  });
}

describe("outbox jobs", () => {
  it("runs the handler in a transaction of the row's shop and completes the row", async () => {
    const seen: { shop: string; payload: unknown; attempts: number }[] = [];
    const entry: OutboxHandlerEntry = {
      eventType: "order.accepted",
      handler: async (ctx) => {
        await ctx.inTx(() => Promise.resolve());
        seen.push({ shop: ctx.shopId, payload: ctx.event.payload, attempts: ctx.event.attempts });
      },
    };
    const t = makeJobEnv({ outboxEntries: [entry] });
    await t.write(SHOP_A, "order.accepted", "o1", { payload: { orderId: "abc" } });
    const before = t.env.contexts.length;
    expect(await run(t)).toEqual([]);
    expect(seen).toEqual([{ shop: SHOP_A, payload: { orderId: "abc" }, attempts: 1 }]);
    expect(t.outboxRepo.byKey(SHOP_A, "o1")?.status).toBe("processed");
    // every transaction the job opened after the dispatch was for shop A
    expect(
      t.env.contexts
        .slice(before)
        .filter((c) => c.shopId !== null)
        .every((c) => c.shopId === SHOP_A),
    ).toBe(true);
  });
  it("a handler can write a follow-up event only for its own shop", async () => {
    const t = makeJobEnv({
      outboxEntries: [
        {
          eventType: "step.one",
          handler: async (ctx) => {
            await ctx.inTx((q) =>
              ctx.outbox.enqueue(q, {
                shopId: ctx.shopId,
                eventType: "step.two",
                idempotencyKey: `two:${ctx.event.id}`,
              }),
            );
            await ctx.inTx((q) =>
              ctx.outbox.enqueue(q, {
                shopId: SHOP_B,
                eventType: "step.two",
                idempotencyKey: "evil",
              }),
            );
          },
        },
      ],
    });
    await t.write(SHOP_A, "step.one", "s1");
    await run(t);
    expect(t.outboxRepo.byKey(SHOP_A, "s1")?.status).toBe("failed"); // the second write was refused by the shop check
    expect(t.outboxRepo.byKey(SHOP_B, "evil")).toBeUndefined();
  });
  it("job data naming another shop finds no row: nothing runs", async () => {
    let called = false;
    const t = makeJobEnv({
      outboxEntries: [{ eventType: "a.b", handler: () => ((called = true), Promise.resolve()) }],
    });
    const w = await t.write(SHOP_A, "a.b", "x");
    await t.runtime.start();
    const [claimed] = await t.outbox.claim();
    expect(claimed?.id).toBe(w.id);
    await t.runtime.runOutboxJob(def("outbox.deliver"), {
      id: "j",
      data: { eventId: w.id, shopId: SHOP_B },
    });
    expect(called).toBe(false);
    expect(t.outboxRepo.byKey(SHOP_A, "x")?.status).toBe("processing");
  });
  it("refuses job data with anything beyond the two ids", async () => {
    const t = makeJobEnv();
    await expect(
      t.runtime.runOutboxJob(def("outbox.deliver"), {
        id: "j",
        data: { eventId: RUN_ID, shopId: SHOP_A, text: "hi" },
      }),
    ).rejects.toThrow(/not \{ eventId, shopId \}/);
  });
  it("a stale job (row already finished) does nothing", async () => {
    let calls = 0;
    const t = makeJobEnv({
      outboxEntries: [{ eventType: "a.b", handler: () => ((calls += 1), Promise.resolve()) }],
    });
    await t.write(SHOP_A, "a.b", "x");
    await run(t);
    const row = t.outboxRepo.byKey(SHOP_A, "x")!;
    await t.runtime.runOutboxJob(def("outbox.deliver"), {
      id: "again",
      data: { eventId: row.id, shopId: SHOP_A },
    });
    expect(calls).toBe(1);
  });
  it("a thrown error fails the row with backoff and is not thrown to the queue; a permanent error is dead at once", async () => {
    const t = makeJobEnv({
      outboxEntries: [
        {
          eventType: "flaky.one",
          handler: () => Promise.reject(new Error("provider down for 0300 1234567")),
        },
        {
          eventType: "bad.one",
          handler: () => Promise.reject(new PermanentJobError("no such product")),
        },
        {
          eventType: "slow.one",
          handler: () => Promise.reject(new RetryLaterError("rate limited", 120)),
        },
      ],
    });
    await t.write(SHOP_A, "flaky.one", "f");
    await t.write(SHOP_A, "bad.one", "b");
    await t.write(SHOP_A, "slow.one", "s");
    expect(await run(t)).toEqual([]);
    const f = t.outboxRepo.byKey(SHOP_A, "f")!;
    expect(f.status).toBe("failed");
    expect(f.last_error).not.toContain("1234567");
    expect(f.available_at).toBe(t.clock.now + 15_000);
    expect(t.outboxRepo.byKey(SHOP_A, "b")?.status).toBe("dead");
    expect(t.outboxRepo.byKey(SHOP_A, "s")?.available_at).toBe(t.clock.now + 120_000);
  });
  it("an event type nobody handles yet is failed (transient), never dropped, so a rolling deploy loses nothing", async () => {
    const t = makeJobEnv();
    await t.write(SHOP_A, "from.the.future", "x");
    await run(t);
    const row = t.outboxRepo.byKey(SHOP_A, "x")!;
    expect(row.status).toBe("failed");
    expect(row.last_error).toContain("no handler");
  });
  it("after the last attempt the row is dead and shows in the dead-letter list", async () => {
    const t = makeJobEnv({
      outboxEntries: [
        {
          eventType: "a.b",
          retry: { maxAttempts: 2, baseSeconds: 5, capSeconds: 5 },
          handler: () => Promise.reject(new Error("no")),
        },
      ],
    });
    await t.write(SHOP_A, "a.b", "x");
    await run(t);
    t.clock.now += 10_000;
    await t.dispatcher.dispatchOnce();
    await t.queue.drain();
    expect(t.outboxRepo.byKey(SHOP_A, "x")).toMatchObject({ status: "dead", attempts: 2 });
  });
  it("an agent run goes through the agent queue and runs once per thread at a time", async () => {
    const order: string[] = [];
    const t = makeJobEnv({
      outboxEntries: [
        {
          eventType: "agent.run",
          queue: "agent.run",
          ai: true,
          handler: (ctx) => (order.push(String(ctx.event.payload["runId"])), Promise.resolve()),
        },
      ],
    });
    await t.env.tx.inJobTx(SHOP_A, (q) =>
      enqueueAgentRun(t.outbox, q, {
        shopId: SHOP_A,
        agentId: AGENT,
        runId: RUN_ID,
        threadKey: "conv1",
        trigger: "message",
      }),
    );
    await t.env.tx.inJobTx(SHOP_A, (q) =>
      enqueueAgentRun(t.outbox, q, {
        shopId: SHOP_A,
        agentId: AGENT,
        runId: "33333333-3333-4333-8333-333333333333",
        threadKey: "conv1",
        trigger: "message",
      }),
    );
    await run(t);
    expect(order).toEqual([RUN_ID]); // the second turn of the same thread waits
    await t.dispatcher.dispatchOnce();
    await t.queue.drain();
    expect(order).toHaveLength(2);
    expect(t.queue.sent.every((s) => s.queue === "agent.run")).toBe(true);
  });
});

describe("enqueueAgentRun", () => {
  it("is idempotent per run id and refuses other fields", async () => {
    const t = makeJobEnv();
    const input = {
      shopId: SHOP_A,
      agentId: AGENT,
      runId: RUN_ID,
      threadKey: "c",
      trigger: "message",
    };
    const a = await t.env.tx.inJobTx(SHOP_A, (q) => enqueueAgentRun(t.outbox, q, input));
    const b = await t.env.tx.inJobTx(SHOP_A, (q) => enqueueAgentRun(t.outbox, q, input));
    expect(b).toEqual({ id: a.id, inserted: false });
    expect(t.outboxRepo.events[0]).toMatchObject({
      event_type: "agent.run",
      thread_key: "agent:c",
      aggregate_type: "agent_run",
      payload: { agentId: AGENT, runId: RUN_ID, trigger: "message" },
    });
    await expect(
      t.env.tx.inJobTx(SHOP_A, (q) =>
        enqueueAgentRun(t.outbox, q, { ...input, text: "hello" } as never),
      ),
    ).rejects.toThrow();
  });
});

describe("webhook jobs", () => {
  it("reads the event in its shop, hands the payload to the provider's handler and completes it", async () => {
    const seen: unknown[] = [];
    const t = makeJobEnv({
      webhookEntries: [
        {
          providerKey: "test_hook",
          handler: (ctx) => (
            seen.push([ctx.shopId, ctx.event.providerKey, ctx.payload]),
            Promise.resolve()
          ),
        },
      ],
    });
    await t.putWebhook("e1");
    expect(await run(t)).toEqual([]);
    expect(seen).toEqual([[SHOP_A, "test_hook", { key: "e1" }]]);
    expect(t.inboxRepo.events[0]?.status).toBe("processed");
    expect(ACC_A).toBeDefined();
  });
  it("a provider without a handler is failed and retried, not dropped; a permanent error is dead", async () => {
    const t = makeJobEnv();
    await t.putWebhook("e1");
    await run(t);
    expect(t.inboxRepo.events[0]?.status).toBe("failed");
    const t2 = makeJobEnv({
      webhookEntries: [
        {
          providerKey: "test_hook",
          handler: () => Promise.reject(new PermanentJobError("unreadable")),
        },
      ],
    });
    await t2.putWebhook("e1");
    await run(t2);
    expect(t2.inboxRepo.events[0]?.status).toBe("dead");
  });
  it("another shop's job data finds nothing", async () => {
    let called = false;
    const t = makeJobEnv({
      webhookEntries: [
        { providerKey: "test_hook", handler: () => ((called = true), Promise.resolve()) },
      ],
    });
    const a = await t.putWebhook("e1");
    await t.runtime.start();
    await t.inbox.claim();
    await t.runtime.runWebhookJob(def("webhook.process"), {
      id: "j",
      data: { eventId: a.id, shopId: SHOP_B },
    });
    expect(called).toBe(false);
  });
});

describe("scheduled jobs", () => {
  it("runs the task of its queue and lets a failure reach the queue (the next tick tries again)", async () => {
    let ran = 0;
    const t = makeJobEnv({
      maintenance: {
        "maintenance.purge_outbox": () => ((ran += 1), Promise.resolve({ deleted: 2 })),
        "maintenance.queue_stats": () => Promise.reject(new Error("db down")),
      },
    });
    await t.runtime.runScheduledJob(def("maintenance.purge_outbox"), { id: "j", data: {} });
    expect(ran).toBe(1);
    await expect(
      t.runtime.runScheduledJob(def("maintenance.queue_stats"), { id: "j", data: {} }),
    ).rejects.toThrow("db down");
  });
  it("refuses data on a scheduled job", async () => {
    const t = makeJobEnv();
    await expect(
      t.runtime.runScheduledJob(def("maintenance.purge_outbox"), {
        id: "j",
        data: { shopId: SHOP_A },
      }),
    ).rejects.toThrow(/must be empty/);
  });
});

describe("a shop that does not run (phase 163)", () => {
  it("an outbox event of a closed or suspended shop is dropped: the handler is not called and the row is completed", async () => {
    let called = false;
    const t = makeJobEnv({
      outboxEntries: [
        {
          eventType: "order.accepted",
          handler: () => {
            called = true;
            return Promise.resolve();
          },
        },
      ],
      shopRunning: async (shop) => shop !== SHOP_A,
    });
    await t.write(SHOP_A, "order.accepted", "o1");
    expect(await run(t)).toEqual([]);
    expect(called).toBe(false);
    expect(t.outboxRepo.byKey(SHOP_A, "o1")?.status).toBe("processed");
  });
  it("a webhook event of a closed or suspended shop is dropped and completed without the provider handler", async () => {
    let called = false;
    const t = makeJobEnv({
      webhookEntries: [
        {
          providerKey: "test_hook",
          handler: () => {
            called = true;
            return Promise.resolve();
          },
        },
      ],
      shopRunning: async () => false,
    });
    await t.putWebhook("e1");
    expect(await run(t)).toEqual([]);
    expect(called).toBe(false);
    expect(t.inboxRepo.events[0]?.status).toBe("processed");
  });
  it("a shop that runs is handled as before, and the question is asked with the shop of the event", async () => {
    const asked: string[] = [];
    let called = false;
    const t = makeJobEnv({
      outboxEntries: [
        {
          eventType: "order.accepted",
          handler: () => {
            called = true;
            return Promise.resolve();
          },
        },
      ],
      shopRunning: async (shop) => {
        asked.push(shop);
        return true;
      },
    });
    await t.write(SHOP_A, "order.accepted", "o1");
    await run(t);
    expect(called).toBe(true);
    expect(asked).toEqual([SHOP_A]);
  });
});
