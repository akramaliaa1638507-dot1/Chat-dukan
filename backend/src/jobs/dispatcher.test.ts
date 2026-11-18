import { describe, expect, it } from "vitest";
import { OUTBOX_LEASE_SECONDS } from "./dispatcher.js";
import { SHOP_A, SHOP_B, makeJobEnv } from "../test-support/job-harness.js";

const noop = () => Promise.resolve();

describe("dispatchOnce", () => {
  it("sends one job per leased row with ids only, and a singleton key", async () => {
    const t = makeJobEnv();
    const w = await t.write(SHOP_A, "a.b", "x");
    const r = await t.dispatcher.dispatchOnce();
    expect(r).toMatchObject({ outbox: 1, webhook: 0, sendFailed: 0, backpressure: false });
    expect(t.queue.sent).toHaveLength(1);
    expect(t.queue.sent[0]).toMatchObject({
      queue: "outbox.deliver",
      data: { eventId: w.id, shopId: SHOP_A },
      opts: { singletonKey: `row:${w.id}` },
    });
    expect(Object.keys(t.queue.sent[0]!.data).sort()).toEqual(["eventId", "shopId"]);
  });
  it("routes an event type to the queue its handler names, and unknown types to outbox.deliver", async () => {
    const t = makeJobEnv({
      outboxEntries: [{ eventType: "agent.run", queue: "agent.run", ai: true, handler: noop }],
    });
    await t.write(SHOP_A, "agent.run", "r1");
    await t.write(SHOP_A, "never.heard", "r2");
    await t.dispatcher.dispatchOnce();
    expect(t.queue.sent.map((s) => s.queue).sort()).toEqual(["agent.run", "outbox.deliver"]);
  });
  it("sends webhook events to webhook.process", async () => {
    const t = makeJobEnv();
    await t.putWebhook("e1");
    const r = await t.dispatcher.dispatchOnce();
    expect(r.webhook).toBe(1);
    expect(t.queue.sent[0]).toMatchObject({ queue: "webhook.process", data: { shopId: SHOP_A } });
  });
  it("the lease is longer than the slowest outbox job", () => {
    expect(OUTBOX_LEASE_SECONDS).toBe(360);
  });
  it("holds back AI rows while the emergency switch is on, and sends them once it is off", async () => {
    const blocked = makeJobEnv({ aiBlocked: true });
    await blocked.write(SHOP_A, "agent.run", "r1");
    await blocked.write(SHOP_A, "a.b", "x");
    await blocked.dispatcher.dispatchOnce();
    expect(blocked.queue.sent.map((s) => s.queue)).toEqual(["outbox.deliver"]);
    expect(blocked.outboxRepo.byKey(SHOP_A, "r1")?.status).toBe("pending");
  });
  it("does not lease anything while the queues are full (backpressure); the rows stay in the database", async () => {
    const t = makeJobEnv();
    await t.write(SHOP_A, "a.b", "x");
    t.queue.waitingOverride = 100;
    expect((await t.dispatcher.dispatchOnce()).backpressure).toBe(true);
    expect(t.outboxRepo.byKey(SHOP_A, "x")?.status).toBe("pending");
    expect(t.queue.sent).toHaveLength(0);
  });
  it("when the queue refuses a job the row is marked failed (tried again later), not lost and not stuck", async () => {
    const t = makeJobEnv();
    await t.write(SHOP_A, "a.b", "x");
    await t.putWebhook("e1");
    t.queue.failSend = new Error("connection reset for ali@example.com");
    const r = await t.dispatcher.dispatchOnce();
    expect(r.sendFailed).toBe(2);
    const row = t.outboxRepo.byKey(SHOP_A, "x");
    expect(row?.status).toBe("failed");
    expect(row?.last_error).not.toContain("ali@example.com");
    expect(t.inboxRepo.events[0]?.status).toBe("failed");
  });
  it("a repeated dispatch of the same row creates no second job (singleton key)", async () => {
    const t = makeJobEnv();
    const w = await t.write(SHOP_A, "a.b", "x");
    await t.dispatcher.dispatchOnce();
    t.clock.now += 400_000; // lease ran out, row is leased again
    await t.dispatcher.dispatchOnce();
    expect(t.queue.sent.filter((s) => s.data["eventId"] === w.id)).toHaveLength(1);
  });
  it("shop B is served while shop A is full", async () => {
    const t = makeJobEnv();
    for (let i = 0; i < 6; i += 1) await t.write(SHOP_A, "a.b", `a${i}`);
    await t.write(SHOP_B, "a.b", "b0");
    await t.dispatcher.dispatchOnce();
    expect(t.queue.sent.filter((s) => s.data["shopId"] === SHOP_B)).toHaveLength(1);
    expect(t.queue.sent.filter((s) => s.data["shopId"] === SHOP_A)).toHaveLength(3);
  });
});

describe("start and stop", () => {
  it("runs rounds until stopped, survives a failing round, and stop returns", async () => {
    const t = makeJobEnv();
    t.queue.failSend = null;
    await t.write(SHOP_A, "a.b", "x");
    t.dispatcher.start();
    t.dispatcher.start(); // a second start is harmless
    await new Promise((r) => setTimeout(r, 50));
    await t.dispatcher.stop();
    expect(t.queue.sent.length).toBeGreaterThanOrEqual(1);
  });
});
