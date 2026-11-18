import { describe, expect, it } from "vitest";
import { DEFAULT_RETRY } from "./backoff.js";
import { OutboxInputError } from "./outbox.js";
import { SHOP_A, SHOP_B, makeJobEnv } from "../test-support/job-harness.js";

describe("enqueue", () => {
  it("writes one row per idempotency key and returns the first row on a repeat", async () => {
    const t = makeJobEnv();
    const a = await t.write(SHOP_A, "order.accepted", "k1");
    const b = await t.write(SHOP_A, "order.accepted", "k1");
    expect(a.inserted).toBe(true);
    expect(b).toEqual({ id: a.id, inserted: false });
    expect(t.outboxRepo.events).toHaveLength(1);
  });
  it("the same key in two shops is two rows", async () => {
    const t = makeJobEnv();
    await t.write(SHOP_A, "order.accepted", "k1");
    await t.write(SHOP_B, "order.accepted", "k1");
    expect(t.outboxRepo.events).toHaveLength(2);
  });
  it("refuses a shop other than the shop of the transaction", async () => {
    const t = makeJobEnv();
    await expect(
      t.env.tx.inJobTx(SHOP_A, (q) =>
        t.outbox.enqueue(q, { shopId: SHOP_B, eventType: "a.b", idempotencyKey: "x" }),
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      t.env.tx.inJobTx(null, (q) =>
        t.outbox.enqueue(q, { shopId: SHOP_A, eventType: "a.b", idempotencyKey: "x" }),
      ),
    ).rejects.toMatchObject({ code: "42501" });
    expect(t.outboxRepo.events).toHaveLength(0);
  });
  it("is rolled back with the business change: a failing transaction leaves no event", async () => {
    const t = makeJobEnv();
    await expect(
      t.env.tx.inJobTx(SHOP_A, async (q) => {
        await t.outbox.enqueue(q, { shopId: SHOP_A, eventType: "a.b", idempotencyKey: "x" });
        throw new Error("business change failed");
      }),
    ).rejects.toThrow();
    expect(t.outboxRepo.events).toHaveLength(0);
  });
  it("refuses message text, nested data and bad names, and never echoes the value", async () => {
    const t = makeJobEnv();
    const secret = "hello customer, my number is private ".repeat(5);
    const err = await t
      .write(SHOP_A, "a.b", "k", { payload: { text: secret } })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OutboxInputError);
    expect((err as Error).message).not.toContain("hello");
    await expect(t.write(SHOP_A, "Bad Type", "k")).rejects.toBeInstanceOf(OutboxInputError);
    await expect(t.write(SHOP_A, "a.b", "")).rejects.toBeInstanceOf(OutboxInputError);
  });
});

describe("claim", () => {
  it("leases due rows and counts the attempt; a future row waits", async () => {
    const t = makeJobEnv();
    await t.write(SHOP_A, "a.b", "now");
    await t.write(SHOP_A, "a.b", "later", { availableAt: new Date(t.clock.now + 60_000) });
    const got = await t.outbox.claim();
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ shopId: SHOP_A, eventType: "a.b", attempts: 1 });
    expect(await t.outbox.claim()).toHaveLength(0);
  });
  it("a noisy shop cannot take more than its cap, and a quiet shop still gets its turn (round robin)", async () => {
    const t = makeJobEnv();
    for (let i = 0; i < 10; i += 1) await t.write(SHOP_A, "a.b", `a${i}`);
    await t.write(SHOP_B, "a.b", "b0");
    const got = await t.outbox.claim({ limit: 20, perShop: 3 });
    expect(got.filter((g) => g.shopId === SHOP_A)).toHaveLength(3);
    expect(got.filter((g) => g.shopId === SHOP_B)).toHaveLength(1);
    // running rows count against the cap: nothing more of shop A until some finish
    expect(await t.outbox.claim({ limit: 20, perShop: 3 })).toHaveLength(0);
    const first = got.find((g) => g.shopId === SHOP_A);
    await t.outbox.complete(SHOP_A, first!.id);
    expect(
      (await t.outbox.claim({ limit: 20, perShop: 3 })).filter((g) => g.shopId === SHOP_A),
    ).toHaveLength(1);
  });
  it("round robin: with a small limit every shop gets its oldest row before any shop gets a second", async () => {
    const t = makeJobEnv();
    await t.write(SHOP_A, "a.b", "a0");
    await t.write(SHOP_A, "a.b", "a1");
    await t.write(SHOP_B, "a.b", "b0");
    const got = await t.outbox.claim({ limit: 2, perShop: 3 });
    expect(got.map((g) => g.shopId).sort()).toEqual([SHOP_A, SHOP_B].sort());
  });
  it("two rows of one thread never run together: one is claimed, the other waits until it finishes", async () => {
    const t = makeJobEnv();
    await t.write(SHOP_A, "agent.run", "r1", { threadKey: "agent:t1" });
    await t.write(SHOP_A, "agent.run", "r2", { threadKey: "agent:t1" });
    await t.write(SHOP_A, "agent.run", "r3", { threadKey: "agent:t2" });
    const got = await t.outbox.claim({ limit: 10, perShop: 5 });
    expect(got.map((g) => g.threadKey).sort()).toEqual(["agent:t1", "agent:t2"]);
    expect(await t.outbox.claim({ limit: 10, perShop: 5 })).toHaveLength(0);
    await t.outbox.complete(SHOP_A, got.find((g) => g.threadKey === "agent:t1")!.id);
    const next = await t.outbox.claim({ limit: 10, perShop: 5 });
    expect(next).toHaveLength(1);
    expect(t.outboxRepo.events.find((e) => e.id === next[0]!.id)?.idempotency_key).toBe("r2");
  });
  it("the same thread key in another shop is a different thread", async () => {
    const t = makeJobEnv();
    await t.write(SHOP_A, "agent.run", "r1", { threadKey: "agent:t1" });
    await t.write(SHOP_B, "agent.run", "r1", { threadKey: "agent:t1" });
    expect(await t.outbox.claim()).toHaveLength(2);
  });
  it("leaves excluded types pending (the emergency AI switch) and loses nothing", async () => {
    const t = makeJobEnv();
    await t.write(SHOP_A, "agent.run", "r1");
    await t.write(SHOP_A, "a.b", "x1");
    expect((await t.outbox.claim({ excludeTypes: ["agent.run"] })).map((g) => g.eventType)).toEqual(
      ["a.b"],
    );
    expect(t.outboxRepo.byKey(SHOP_A, "r1")?.status).toBe("pending");
    expect((await t.outbox.claim()).map((g) => g.eventType)).toEqual(["agent.run"]);
  });
  it("a lease that ran out is claimed again and counts as an attempt; after the maximum the row is dead", async () => {
    const t = makeJobEnv();
    await t.write(SHOP_A, "a.b", "x");
    for (let i = 1; i <= 3; i += 1) {
      const got = await t.outbox.claim({ maxAttempts: 3, leaseSeconds: 10 });
      expect(got[0]?.attempts).toBe(i);
      t.clock.now += 11_000;
    }
    expect(await t.outbox.claim({ maxAttempts: 3, leaseSeconds: 10 })).toHaveLength(0);
    expect(t.outboxRepo.byKey(SHOP_A, "x")?.status).toBe("dead");
  });
  it("refuses limits out of range", async () => {
    const t = makeJobEnv();
    await expect(t.outbox.claim({ limit: 0 })).rejects.toMatchObject({ code: "22023" });
  });
});

describe("complete and fail", () => {
  it("only a transaction of the row's own shop can finish a row, and only while it is leased", async () => {
    const t = makeJobEnv();
    await t.write(SHOP_A, "a.b", "x");
    const [row] = await t.outbox.claim();
    expect(await t.outbox.complete(SHOP_B, row!.id)).toBe(false);
    expect(await t.outbox.fail(SHOP_B, row!, "e", { policy: DEFAULT_RETRY })).toBe("ignored");
    expect(await t.outbox.complete(SHOP_A, row!.id)).toBe(true);
    expect(await t.outbox.complete(SHOP_A, row!.id)).toBe(false);
  });
  it("a transient failure retries with backoff; the last attempt or a permanent failure is dead", async () => {
    const t = makeJobEnv();
    await t.write(SHOP_A, "a.b", "x");
    const policy = { maxAttempts: 2, baseSeconds: 30, capSeconds: 60 };
    const [r1] = await t.outbox.claim();
    expect(await t.outbox.fail(SHOP_A, r1!, "boom", { policy })).toBe("failed");
    expect(await t.outbox.claim()).toHaveLength(0);
    t.clock.now += 31_000;
    const [r2] = await t.outbox.claim();
    expect(r2?.attempts).toBe(2);
    expect(await t.outbox.fail(SHOP_A, r2!, "boom", { policy })).toBe("dead");

    await t.write(SHOP_A, "a.b", "y");
    const [r3] = await t.outbox.claim();
    expect(
      await t.outbox.fail(SHOP_A, r3!, "bad data", { policy: DEFAULT_RETRY, permanent: true }),
    ).toBe("dead");
  });
  it("an explicit wait from the handler wins over the backoff, within one day", async () => {
    const t = makeJobEnv();
    await t.write(SHOP_A, "a.b", "x");
    const [r] = await t.outbox.claim();
    await t.outbox.fail(SHOP_A, r!, "slow down", {
      policy: DEFAULT_RETRY,
      retryAfterSeconds: 999_999,
    });
    expect(t.outboxRepo.byKey(SHOP_A, "x")?.available_at).toBe(t.clock.now + 86_400_000);
  });
});

describe("purge", () => {
  it("deletes processed rows older than the period, keeps newer, waiting and dead rows, refuses under 7 days", async () => {
    const t = makeJobEnv();
    await t.write(SHOP_A, "a.b", "old");
    const [o] = await t.outbox.claim();
    await t.outbox.complete(SHOP_A, o!.id);
    t.clock.now += 31 * 86_400_000;
    await t.write(SHOP_A, "a.b", "fresh");
    await t.write(SHOP_A, "a.b", "dead");
    const claimed = await t.outbox.claim();
    const dead = claimed.find(
      (c) => t.outboxRepo.events.find((e) => e.id === c.id)?.idempotency_key === "dead",
    )!;
    await t.outbox.fail(SHOP_A, dead, "x", { policy: DEFAULT_RETRY, permanent: true });
    expect(await t.outbox.purge()).toBe(1);
    expect(t.outboxRepo.events.map((e) => e.idempotency_key).sort()).toEqual(["dead", "fresh"]);
    await expect(t.outbox.purge(3)).rejects.toMatchObject({ code: "22023" });
  });
});
