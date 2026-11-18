import { beforeEach, describe, expect, it } from "vitest";
import { FakePrivacyEnv } from "../test-support/fake-privacy.js";
import { FakeWebhookInbox } from "../test-support/fake-webhooks.js";
import {
  WEBHOOK_LEASE_SECONDS,
  WEBHOOK_MAX_ATTEMPTS,
  backoffSeconds,
  createWebhookInbox,
} from "./inbox.js";

const SHOP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SHOP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ACC_A = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const ACC_B = "b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1";
const HASH = "ab".repeat(32);
const DAY = 86_400_000;

let env: FakePrivacyEnv;
let repo: FakeWebhookInbox;
let inbox: ReturnType<typeof createWebhookInbox>;

beforeEach(() => {
  env = new FakePrivacyEnv();
  repo = new FakeWebhookInbox(env);
  inbox = createWebhookInbox({ tx: env.tx, repo, random: () => 0 });
  repo.addAccount({
    id: ACC_A,
    shop_id: SHOP_A,
    provider_key: "test_hook",
    external_account_id: "EXT-A",
  });
  repo.addAccount({
    id: ACC_B,
    shop_id: SHOP_B,
    provider_key: "test_hook",
    external_account_id: "EXT-B",
  });
});

const put = (key: string, o: { shop?: "A" | "B" | null } = { shop: "A" }) =>
  env.tx.inJobTx(null, (q) =>
    repo.accept(q, {
      providerKey: "test_hook",
      dedupeKey: key,
      eventType: "message",
      integrationAccountId: o.shop === "A" ? ACC_A : o.shop === "B" ? ACC_B : null,
      shopId: o.shop === "A" ? SHOP_A : o.shop === "B" ? SHOP_B : null,
      externalAccountId: null,
      bodySha256: HASH,
      payload: { key },
      occurredAt: null,
    }),
  );

describe("backoffSeconds", () => {
  it("doubles from 15 seconds up to a cap of 6 hours", () => {
    expect([1, 2, 3, 4, 5].map((n) => backoffSeconds(n, () => 0))).toEqual([15, 30, 60, 120, 240]);
    expect(backoffSeconds(30, () => 0)).toBe(6 * 3600);
  });
  it("adds at most 20 percent of jitter", () => {
    expect(backoffSeconds(3, () => 1)).toBe(72);
    expect(backoffSeconds(3, () => 0.5)).toBe(66);
    expect(backoffSeconds(30, () => 1)).toBeLessThanOrEqual(86_400);
  });
  it("never goes below the first step", () => {
    expect(backoffSeconds(0, () => 0)).toBe(15);
  });
});

describe("claiming", () => {
  it("takes due events of resolved shops only, never an unresolved one, and leases them", async () => {
    await put("a");
    await put("b", { shop: "B" });
    await put("unresolved", { shop: null });
    const got = await inbox.claim(10);
    expect(got.map((e) => e.shop_id).sort()).toEqual([SHOP_A, SHOP_B]);
    expect(got.every((e) => e.attempts === 1)).toBe(true);
    expect(repo.eventByDedupe("unresolved")?.status).toBe("accepted");
    expect(await inbox.claim(10)).toEqual([]); // leased
  });

  it("respects the limit and the order of arrival", async () => {
    for (const k of ["e1", "e2", "e3"]) {
      repo.clock.now += 1000;
      await put(k);
    }
    expect(
      (await inbox.claim(2)).map((e) => repo.events.find((x) => x.id === e.id)?.dedupe_key),
    ).toEqual(["e1", "e2"]);
    expect(
      (await inbox.claim(2)).map((e) => repo.events.find((x) => x.id === e.id)?.dedupe_key),
    ).toEqual(["e3"]);
  });

  it("a worker that vanished: the lease runs out and the event is claimed again, counting as an attempt", async () => {
    await put("a");
    await inbox.claim(1);
    repo.clock.now += (WEBHOOK_LEASE_SECONDS + 1) * 1000;
    const again = await inbox.claim(1);
    expect(again).toHaveLength(1);
    expect(again[0]?.attempts).toBe(2);
  });

  it("an event whose lease ran out at the maximum becomes dead instead of looping", async () => {
    await put("a");
    for (let i = 0; i < WEBHOOK_MAX_ATTEMPTS; i += 1) {
      expect(await inbox.claim(1)).toHaveLength(1);
      repo.clock.now += (WEBHOOK_LEASE_SECONDS + 1) * 1000;
    }
    expect(await inbox.claim(1)).toEqual([]);
    expect(repo.eventByDedupe("a")).toMatchObject({
      status: "dead",
      last_error: "lease expired too many times",
    });
  });

  it("refuses limits outside the allowed range", async () => {
    await expect(inbox.claim(0)).rejects.toMatchObject({ code: "22023" });
    await expect(inbox.claim(201)).rejects.toMatchObject({ code: "22023" });
  });
});

describe("finishing", () => {
  it("complete: only the holder of the lease, once", async () => {
    await put("a");
    const [e] = await inbox.claim(1);
    expect(await inbox.complete(e!.id)).toBe(true);
    expect(await inbox.complete(e!.id)).toBe(false);
    expect(repo.eventByDedupe("a")).toMatchObject({
      status: "processed",
      locked_until: null,
      last_error: null,
    });
  });

  it("complete or fail of an event that was never claimed changes nothing", async () => {
    const { id } = await put("a");
    expect(await inbox.complete(id)).toBe(false);
    expect(await inbox.fail({ id, attempts: 1 }, "x")).toBe("ignored");
    expect(repo.eventByDedupe("a")?.status).toBe("accepted");
  });

  it("a transient failure waits with backoff and is tried again", async () => {
    await put("a");
    const [e] = await inbox.claim(1);
    expect(await inbox.fail(e!, "provider down")).toBe("failed");
    const row = repo.eventByDedupe("a")!;
    expect(row).toMatchObject({ status: "failed", last_error: "provider down" });
    expect(row.next_attempt_at).toBe(repo.clock.now + 15_000);
    expect(await inbox.claim(1)).toEqual([]);
    repo.clock.now += 15_000;
    expect(await inbox.claim(1)).toHaveLength(1);
  });

  it("retries grow longer, and after the maximum attempts the event is dead", async () => {
    await put("a");
    const waits: number[] = [];
    let outcome = "";
    for (let i = 1; i <= WEBHOOK_MAX_ATTEMPTS; i += 1) {
      const [e] = await inbox.claim(1);
      expect(e?.attempts).toBe(i);
      outcome = await inbox.fail(e!, "still failing");
      waits.push((repo.eventByDedupe("a")!.next_attempt_at - repo.clock.now) / 1000);
      repo.clock.now += 7 * 3600_000;
    }
    expect(outcome).toBe("dead");
    expect(waits.slice(0, 4)).toEqual([15, 30, 60, 120]);
    expect(await inbox.claim(1)).toEqual([]);
  });

  it("a permanent failure is dead at once and a long error is cut to 500 characters", async () => {
    await put("a");
    const [e] = await inbox.claim(1);
    expect(await inbox.fail(e!, "x".repeat(900), { permanent: true })).toBe("dead");
    expect(repo.eventByDedupe("a")?.last_error).toHaveLength(500);
  });
});

describe("retention", () => {
  it("blanks the payload of finished events older than the period, keeps the row, and leaves waiting and recent events alone", async () => {
    await put("old-done");
    await put("recent-done");
    await put("old-waiting");
    repo.eventByDedupe("old-done")!.received_at -= 100 * DAY;
    repo.eventByDedupe("old-waiting")!.received_at -= 200 * DAY;
    for (const key of ["old-done", "recent-done"]) {
      const e = repo.eventByDedupe(key)!;
      e.status = "processed";
      e.processed_at = key === "old-done" ? repo.clock.now - 100 * DAY : repo.clock.now;
    }
    expect(await inbox.purgePayloads(90)).toBe(1);
    expect(repo.eventByDedupe("old-done")).toMatchObject({ payload: {}, status: "processed" });
    expect(repo.eventByDedupe("old-done")?.payload_purged_at).not.toBeNull();
    expect(repo.eventByDedupe("recent-done")?.payload).toEqual({ key: "recent-done" });
    expect(repo.eventByDedupe("old-waiting")?.payload).toEqual({ key: "old-waiting" });
    expect(await inbox.purgePayloads(90)).toBe(0);
  });

  it("refuses a retention below 7 days", async () => {
    await expect(inbox.purgePayloads(3)).rejects.toMatchObject({ code: "22023" });
  });
});
