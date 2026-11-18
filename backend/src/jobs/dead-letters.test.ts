import { describe, expect, it } from "vitest";
import { DEFAULT_RETRY } from "./backoff.js";
import { createDeadLetterService } from "./dead-letters.js";
import { FakeDeadLetters } from "../test-support/fake-outbox.js";
import { SHOP_A, SHOP_B, makeJobEnv } from "../test-support/job-harness.js";

async function killOutbox(t: ReturnType<typeof makeJobEnv>, shop: string, key: string) {
  await t.write(shop, "a.b", key);
  const claimed = await t.outbox.claim();
  const row = claimed.find((c) => c.shopId === shop)!;
  await t.outbox.fail(shop, row, "gave up", { policy: DEFAULT_RETRY, permanent: true });
}

describe("dead letters", () => {
  it("lists dead outbox rows and dead webhook events together, newest first, with no payload", async () => {
    const t = makeJobEnv();
    const svc = createDeadLetterService({
      tx: t.env.tx,
      repo: new FakeDeadLetters(t.outboxRepo, t.inboxRepo),
    });
    await killOutbox(t, SHOP_A, "o1");
    t.clock.now += 1000;
    const w = await t.putWebhook("e1");
    await t.inbox.claim();
    await t.inbox.fail({ id: w.id, attempts: 1 }, "bad", { permanent: true });
    const page = await svc.list();
    expect(page.items.map((i) => i.source)).toEqual(["webhook", "outbox"]);
    expect(page.items).toHaveLength(2);
    expect(page.items.find((i) => i.source === "webhook")?.kind).toBe("test_hook:message");
    expect(JSON.stringify(page.items)).not.toContain("payload");
    expect(page.nextBefore).toBeNull();
  });
  it("pages with nextBefore", async () => {
    const t = makeJobEnv();
    const svc = createDeadLetterService({
      tx: t.env.tx,
      repo: new FakeDeadLetters(t.outboxRepo, t.inboxRepo),
    });
    for (const [i, shop] of [SHOP_A, SHOP_B, SHOP_A].entries()) {
      await killOutbox(t, shop, `k${i}`);
      t.clock.now += 1000;
    }
    const p1 = await svc.list({ limit: 2 });
    expect(p1.items).toHaveLength(2);
    expect(p1.nextBefore).not.toBeNull();
    expect((await svc.list({ limit: 2, before: p1.nextBefore })).items).toHaveLength(1);
  });
  it("replay starts the row again with zero attempts, once; an unknown source or id is refused", async () => {
    const t = makeJobEnv();
    const svc = createDeadLetterService({
      tx: t.env.tx,
      repo: new FakeDeadLetters(t.outboxRepo, t.inboxRepo),
    });
    await killOutbox(t, SHOP_A, "o1");
    const [d] = (await svc.list()).items;
    expect(await svc.replay("outbox", d!.id)).toBe(true);
    expect(t.outboxRepo.byKey(SHOP_A, "o1")).toMatchObject({ status: "pending", attempts: 0 });
    expect(await svc.replay("outbox", d!.id)).toBe(false);
    await expect(svc.replay("nope" as never, d!.id)).rejects.toThrow();
    await expect(svc.replay("outbox", "not-a-uuid")).rejects.toThrow();
  });
  it("a webhook event whose payload was blanked cannot be replayed", async () => {
    const t = makeJobEnv();
    const svc = createDeadLetterService({
      tx: t.env.tx,
      repo: new FakeDeadLetters(t.outboxRepo, t.inboxRepo),
    });
    const w = await t.putWebhook("e1");
    await t.inbox.claim();
    await t.inbox.fail({ id: w.id, attempts: 1 }, "bad", { permanent: true });
    t.clock.now += 100 * 86_400_000;
    await t.inbox.purgePayloads();
    expect(await svc.replay("webhook", w.id)).toBe(false);
  });
});
