import { beforeEach, describe, expect, it } from "vitest";
import { FakePrivacyEnv } from "../../test-support/fake-privacy.js";
import {
  MIN_RETENTION_DAYS,
  RetentionTargets,
  runRetentionForShop,
  runRetentionSweep,
} from "./retention.js";
import type { RetentionTarget } from "./retention.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const NOW = new Date("2026-11-03T00:00:00Z");
const DAY = 86_400_000;

let env: FakePrivacyEnv;
beforeEach(() => {
  env = new FakePrivacyEnv();
});

function target(
  over: Partial<RetentionTarget> & { id: string },
  seen: Date[] = [],
  deleted = 0,
): RetentionTarget {
  return {
    rule: { setting: "retention_chat_days" },
    run: (_q, ctx) => {
      seen.push(ctx.cutoff);
      return Promise.resolve(deleted);
    },
    ...over,
  };
}

function targets(...list: RetentionTarget[]): RetentionTargets {
  const t = new RetentionTargets();
  for (const x of list) t.register(x);
  return t;
}

describe("RetentionTargets", () => {
  it("refuses bad ids, duplicates and fixed periods under the floor", () => {
    const t = new RetentionTargets();
    expect(() => t.register(target({ id: "Bad Id" }))).toThrow();
    t.register(target({ id: "messages" }));
    expect(() => t.register(target({ id: "messages" }))).toThrow();
    expect(() =>
      t.register(target({ id: "raw", rule: { fixedDays: MIN_RETENTION_DAYS - 1 } })),
    ).toThrow();
    expect(() => t.register(target({ id: "raw2", rule: { fixedDays: 90.5 } }))).toThrow();
    t.register(target({ id: "ok", rule: { fixedDays: MIN_RETENTION_DAYS } }));
  });
});

describe("runRetentionForShop", () => {
  it("does nothing, and asks the database nothing, when no target is registered", async () => {
    const r = await runRetentionForShop({
      tx: env.tx,
      repo: env.repo,
      targets: new RetentionTargets(),
      shopId: SHOP,
      now: NOW,
    });
    expect(r.results).toEqual([]);
    expect(env.contexts).toHaveLength(0);
  });

  it("uses the defaults when the shop chose nothing, and the shop's setting when it did", async () => {
    const seen: Date[] = [];
    const t = targets(
      target({ id: "messages" }, seen),
      target({ id: "media", rule: { setting: "retention_media_days" } }, seen),
      target({ id: "raw", rule: { fixedDays: 90 } }, seen),
    );
    await runRetentionForShop({ tx: env.tx, repo: env.repo, targets: t, shopId: SHOP, now: NOW });
    expect(seen.map((d) => (NOW.getTime() - d.getTime()) / DAY)).toEqual([365, 90, 90]);
    env.settings.set(SHOP, {
      retention_chat_days: 90,
      retention_media_days: 30,
      ai_memory_days: 180,
    });
    seen.length = 0;
    await runRetentionForShop({ tx: env.tx, repo: env.repo, targets: t, shopId: SHOP, now: NOW });
    expect(seen.map((d) => (NOW.getTime() - d.getTime()) / DAY)).toEqual([90, 30, 90]);
  });

  it("runs every target as a background job of this shop", async () => {
    await runRetentionForShop({
      tx: env.tx,
      repo: env.repo,
      targets: targets(target({ id: "messages" })),
      shopId: SHOP,
      now: NOW,
    });
    expect(
      env.contexts.every((c) => c.kind === "job" && c.userId === null && c.shopId === SHOP),
    ).toBe(true);
  });

  it("audits (as the system) only when something was deleted or failed", async () => {
    await runRetentionForShop({
      tx: env.tx,
      repo: env.repo,
      targets: targets(target({ id: "messages" }, [], 0)),
      shopId: SHOP,
      now: NOW,
    });
    expect(env.audits).toHaveLength(0);
    const r = await runRetentionForShop({
      tx: env.tx,
      repo: env.repo,
      targets: targets(target({ id: "messages" }, [], 5)),
      shopId: SHOP,
      now: NOW,
    });
    expect(r.results).toEqual([{ id: "messages", deleted: 5 }]);
    expect(env.audits).toHaveLength(1);
    expect(env.audits[0]!.action).toBe("privacy.retention.run");
    expect(env.audits[0]!.actor_type).toBe("system");
    expect(env.audits[0]!.after).toEqual({ results: [{ id: "messages", deleted: 5 }] });
  });

  it("one failing target does not stop the others, and only its code is reported", async () => {
    const boom = target({
      id: "media",
      run: () =>
        Promise.reject(
          Object.assign(new Error("file store down at /private/x"), { code: "ENOTFOUND" }),
        ),
    });
    const r = await runRetentionForShop({
      tx: env.tx,
      repo: env.repo,
      targets: targets(boom, target({ id: "messages" }, [], 2)),
      shopId: SHOP,
      now: NOW,
    });
    expect(r.results).toEqual([
      { id: "media", error: "ENOTFOUND" },
      { id: "messages", deleted: 2 },
    ]);
    expect(JSON.stringify(env.audits)).not.toContain("/private/x");
  });

  it("never expires anything younger than the floor, whatever the setting says", async () => {
    env.settings.set(SHOP, {
      retention_chat_days: 10,
      retention_media_days: 90,
      ai_memory_days: 365,
    } as never);
    const seen: Date[] = [];
    const r = await runRetentionForShop({
      tx: env.tx,
      repo: env.repo,
      targets: targets(target({ id: "messages" }, seen)),
      shopId: SHOP,
      now: NOW,
    });
    expect(seen).toHaveLength(0);
    expect(r.results).toEqual([{ id: "messages", error: "retention_too_short" }]);
  });
});

describe("runRetentionSweep", () => {
  it("visits shops in pages and says where to continue", async () => {
    env.shops = [
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000002",
      "00000000-0000-4000-8000-000000000003",
    ];
    const t = targets(target({ id: "messages" }, [], 1));
    const a = await runRetentionSweep({
      tx: env.tx,
      repo: env.repo,
      targets: t,
      now: NOW,
      after: null,
      limit: 2,
    });
    expect(a).toEqual({
      shops: 2,
      deleted: 2,
      failed: 0,
      nextAfter: "00000000-0000-4000-8000-000000000002",
    });
    const b = await runRetentionSweep({
      tx: env.tx,
      repo: env.repo,
      targets: t,
      now: NOW,
      after: a.nextAfter,
      limit: 2,
    });
    expect(b).toEqual({ shops: 1, deleted: 1, failed: 0, nextAfter: null });
  });

  it("counts failures", async () => {
    env.shops = [SHOP];
    const t = targets(target({ id: "media", run: () => Promise.reject(new Error("x")) }));
    const r = await runRetentionSweep({
      tx: env.tx,
      repo: env.repo,
      targets: t,
      now: NOW,
      after: null,
      limit: 10,
    });
    expect(r).toEqual({ shops: 1, deleted: 0, failed: 1, nextAfter: null });
  });
});
