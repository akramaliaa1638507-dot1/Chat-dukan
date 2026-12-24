import { describe, expect, it } from "vitest";
import { pino } from "pino";
import type { Queryable } from "../db/pool.js";
import type { StockOps } from "../modules/inventory/stock.js";
import { createDeadLetterService } from "./dead-letters.js";
import { type MaintenanceRepo, createMaintenance } from "./maintenance.js";
import { RetentionTargets } from "../modules/privacy/retention.js";
import { FakeDeadLetters } from "../test-support/fake-outbox.js";
import { SHOP_A, SHOP_B, makeJobEnv } from "../test-support/job-harness.js";

const logger = pino({ level: "silent" });
const live = () => new AbortController().signal;

function setup(
  o: {
    due?: string[];
    shops?: string[];
    expire?: (shop: string) => unknown[];
    drift?: (shop: string) => unknown[];
  } = {},
) {
  const t = makeJobEnv();
  const calls = {
    expire: [] as { shop: string; ctx: string | null }[],
    drift: [] as string[],
    keys: [] as number[],
  };
  const repo: MaintenanceRepo = {
    shopsWithDueReservations: () => Promise.resolve(o.due ?? []),
    listShopIds: (_q: Queryable, after: string | null, limit: number) =>
      Promise.resolve(
        [...(o.shops ?? [])]
          .sort()
          .filter((s) => after === null || s > after)
          .slice(0, limit),
      ),
    purgeRequestKeys: (_q: Queryable, days: number) => (calls.keys.push(days), Promise.resolve(4)),
  };
  const stock = {
    expireDue: (_q: Queryable, shop: string) => {
      calls.expire.push({ shop, ctx: t.env.contexts.at(-1)?.shopId ?? null });
      return Promise.resolve((o.expire?.(shop) ?? []) as never);
    },
    findDrift: (_q: Queryable, shop: string) => (
      calls.drift.push(shop),
      Promise.resolve((o.drift?.(shop) ?? []) as never)
    ),
  } as unknown as StockOps;
  const deadLetters = createDeadLetterService({
    tx: t.env.tx,
    repo: new FakeDeadLetters(t.outboxRepo, t.inboxRepo),
  });
  const tasks = createMaintenance({
    tx: t.env.tx,
    repo,
    stock,
    inbox: t.inbox,
    outbox: t.outbox,
    deadLetters,
    keyRing: null,
    now: () => new Date(t.clock.now),
  });
  return { t, calls, tasks };
}

describe("stock expiry", () => {
  it("works shop by shop, each in a transaction of its own shop, and batches until a short batch", async () => {
    let n = 0;
    const { calls, tasks } = setup({
      due: [SHOP_A, SHOP_B],
      expire: (shop) => (shop === SHOP_A && n++ < 1 ? new Array(100).fill({}) : []),
    });
    const r = await tasks["maintenance.stock_expire"]!({ signal: live(), logger });
    expect(calls.expire.filter((c) => c.shop === SHOP_A)).toHaveLength(2);
    expect(calls.expire.filter((c) => c.shop === SHOP_B)).toHaveLength(1);
    expect(calls.expire.every((c) => c.ctx === c.shop)).toBe(true);
    expect(r).toMatchObject({ shops: 2, expired: 100, failedShops: 0 });
  });
  it("one failing shop does not stop the others", async () => {
    const { tasks } = setup({
      due: [SHOP_A, SHOP_B],
      expire: (shop) => {
        if (shop === SHOP_A) throw new Error("boom");
        return [];
      },
    });
    expect(await tasks["maintenance.stock_expire"]!({ signal: live(), logger })).toMatchObject({
      shops: 2,
      failedShops: 1,
    });
  });
  it("stops early when told to", async () => {
    const { calls, tasks } = setup({ due: [SHOP_A, SHOP_B] });
    const c = new AbortController();
    c.abort();
    await tasks["maintenance.stock_expire"]!({ signal: c.signal, logger });
    expect(calls.expire).toHaveLength(0);
  });
});

describe("stock drift", () => {
  it("checks every shop in its own transaction and counts the shops that drift", async () => {
    const { calls, tasks } = setup({
      shops: [SHOP_A, SHOP_B],
      drift: (s) => (s === SHOP_B ? [{}] : []),
    });
    expect(await tasks["maintenance.stock_drift"]!({ signal: live(), logger })).toMatchObject({
      shops: 2,
      drifting: 1,
      failedShops: 0,
    });
    expect(calls.drift.sort()).toEqual([SHOP_A, SHOP_B]);
  });
});

describe("cleanup tasks", () => {
  it("blank old webhook payloads, delete old outbox rows and old request keys", async () => {
    const { t, calls, tasks } = setup();
    expect(await tasks["maintenance.purge_webhook_payloads"]!({ signal: live(), logger })).toEqual({
      blanked: 0,
    });
    await t.write(SHOP_A, "a.b", "x");
    expect(await tasks["maintenance.purge_outbox"]!({ signal: live(), logger })).toEqual({
      deleted: 0,
    });
    expect(await tasks["maintenance.purge_request_keys"]!({ signal: live(), logger })).toEqual({
      deleted: 4,
    });
    expect(calls.keys).toEqual([7]);
  });
  it("re-wrap does nothing without a key ring", async () => {
    const { tasks } = setup();
    expect(await tasks["maintenance.rewrap_credentials"]!({ signal: live(), logger })).toEqual({
      skipped: 1,
    });
  });
});

describe("queue stats", () => {
  it("counts waiting, running and dead rows and the age of the oldest waiting one", async () => {
    const { t, tasks } = setup();
    await t.write(SHOP_A, "a.b", "x");
    await t.write(SHOP_A, "a.b", "y");
    const [r] = await t.outbox.claim({ limit: 1 });
    await t.outbox.fail(SHOP_A, r!, "x", {
      policy: { maxAttempts: 1, baseSeconds: 1, capSeconds: 1 },
      permanent: true,
    });
    t.clock.now += 90_000;
    const s = await tasks["maintenance.queue_stats"]!({ signal: live(), logger });
    expect(s).toMatchObject({ waiting: 1, running: 0, dead: 1 });
    expect(s["oldestWaitingSeconds"]).toBe(90);
  });
});

describe("retention", () => {
  const build = (withRetention: boolean) => {
    const { t } = setup();
    const ran: { shop: string | null; cutoff: Date }[] = [];
    const targets = new RetentionTargets();
    targets.register({
      id: "chat_messages",
      rule: { setting: "retention_chat_days" },
      run: (_q, ctx) => {
        ran.push({ shop: t.env.contexts.at(-1)?.shopId ?? null, cutoff: ctx.cutoff });
        return Promise.resolve(2);
      },
    });
    t.env.shops = [SHOP_A, SHOP_B];
    const deadLetters = createDeadLetterService({
      tx: t.env.tx,
      repo: new FakeDeadLetters(t.outboxRepo, t.inboxRepo),
    });
    const stock = {} as unknown as StockOps;
    const repo: MaintenanceRepo = {
      shopsWithDueReservations: () => Promise.resolve([]),
      listShopIds: () => Promise.resolve([]),
      purgeRequestKeys: () => Promise.resolve(0),
    };
    const tasks = createMaintenance({
      tx: t.env.tx,
      repo,
      stock,
      inbox: t.inbox,
      outbox: t.outbox,
      deadLetters,
      keyRing: null,
      now: () => new Date("2026-11-13T03:50:00.000Z"),
      ...(withRetention ? { retention: { repo: t.env.repo, targets } } : {}),
    });
    return { tasks, ran };
  };

  it("runs every target for every shop, each in the transaction of its own shop, and sums the counts", async () => {
    const { tasks, ran } = build(true);
    expect(await tasks["maintenance.retention"]!({ signal: live(), logger })).toEqual({
      shops: 2,
      deleted: 4,
      failed: 0,
    });
    expect(ran.map((r) => r.shop).sort()).toEqual([SHOP_A, SHOP_B].sort());
  });

  it("does nothing, and says so, when no retention targets are wired", async () => {
    const { tasks, ran } = build(false);
    expect(await tasks["maintenance.retention"]!({ signal: live(), logger })).toEqual({
      skipped: 1,
    });
    expect(ran).toHaveLength(0);
  });

  it("is a nightly scheduled queue of the catalog", async () => {
    const { QUEUES } = await import("./catalog.js");
    expect(QUEUES.find((q) => q.name === "maintenance.retention")).toMatchObject({
      scope: "platform",
      source: "schedule",
      cron: "50 3 * * *",
    });
  });
});

describe("proposal sweep (33C-3b-2)", () => {
  const build = (
    o: {
      shops?: string[];
      withDeps?: boolean;
      batch?: (
        shop: string,
        round: number,
      ) => { expired: number; lost: number; full: boolean } | Error;
    } = {},
  ) => {
    const t = makeJobEnv();
    const rounds: Record<string, number> = {};
    const seen: { shop: string; ctx: string | null }[] = [];
    const repo: MaintenanceRepo = {
      shopsWithDueReservations: () => Promise.resolve([]),
      listShopIds: () => Promise.resolve([]),
      purgeRequestKeys: () => Promise.resolve(0),
    };
    const stock = {} as unknown as StockOps;
    const deadLetters = createDeadLetterService({
      tx: t.env.tx,
      repo: new FakeDeadLetters(t.outboxRepo, t.inboxRepo),
    });
    const proposals = {
      shopsWithStale: () => Promise.resolve(o.shops ?? []),
      portFor: () => {
        const shop = t.env.contexts.at(-1)?.shopId ?? "";
        const round = (rounds[shop] = (rounds[shop] ?? 0) + 1);
        seen.push({ shop, ctx: t.env.contexts.at(-1)?.shopId ?? null });
        const r = o.batch?.(shop, round) ?? { expired: 0, lost: 0, full: false };
        if (r instanceof Error) throw r;
        const mk = (status: string, i: number) => ({
          id: `p${i}`,
          shopId: shop,
          agentId: "a",
          runId: "r",
          toolKey: "t.k",
          status,
        });
        const rows = [...Array(r.expired).fill("approved"), ...Array(r.lost).fill("executing")].map(
          mk,
        );
        // A full batch answers as many rows as it was asked for; a short one answers the rows it has.
        return {
          lockStale: (_s: string, limit: number) =>
            Promise.resolve(
              r.full ? Array.from({ length: limit }, (_x, i) => mk("approved", i)) : rows,
            ),
          move: () => Promise.resolve(true),
          audit: () => Promise.resolve(),
        };
      },
    };
    const tasks = createMaintenance({
      tx: t.env.tx,
      repo,
      stock,
      inbox: t.inbox,
      outbox: t.outbox,
      deadLetters,
      keyRing: null,
      ...(o.withDeps === false ? {} : { proposals: proposals as never }),
    });
    return { tasks, seen, rounds };
  };

  it("does nothing, and says so, when it is not wired", async () => {
    expect(
      await build({ withDeps: false }).tasks["maintenance.proposal_sweep"]!({
        signal: live(),
        logger,
      }),
    ).toEqual({ skipped: 1 });
  });
  it("works shop by shop, each in the transaction of its own shop, and sums the counts", async () => {
    const { tasks, seen } = build({
      shops: [SHOP_A, SHOP_B],
      batch: (shop) =>
        shop === SHOP_A
          ? { expired: 2, lost: 1, full: false }
          : { expired: 1, lost: 0, full: false },
    });
    expect(await tasks["maintenance.proposal_sweep"]!({ signal: live(), logger })).toEqual({
      shops: 2,
      expired: 3,
      lost: 1,
      failedShops: 0,
    });
    expect(seen.every((c) => c.shop === c.ctx)).toBe(true);
    expect(seen.map((c) => c.shop).sort()).toEqual([SHOP_A, SHOP_B].sort());
  });
  it("goes for another round while the batch is full, and stops at a short one", async () => {
    const { tasks, rounds } = build({
      shops: [SHOP_A],
      batch: (_s, round) => ({ expired: 0, lost: 0, full: round < 3 }),
    });
    await tasks["maintenance.proposal_sweep"]!({ signal: live(), logger });
    expect(rounds[SHOP_A]).toBe(3);
  });
  it("one failing shop does not stop the others", async () => {
    const { tasks } = build({
      shops: [SHOP_A, SHOP_B],
      batch: (shop) => (shop === SHOP_A ? new Error("boom") : { expired: 1, lost: 0, full: false }),
    });
    expect(await tasks["maintenance.proposal_sweep"]!({ signal: live(), logger })).toMatchObject({
      shops: 2,
      expired: 1,
      failedShops: 1,
    });
  });
  it("stops early when told to", async () => {
    const { tasks, seen } = build({ shops: [SHOP_A, SHOP_B] });
    const c = new AbortController();
    c.abort();
    await tasks["maintenance.proposal_sweep"]!({ signal: c.signal, logger });
    expect(seen).toHaveLength(0);
  });
  it("is a scheduled queue of the catalog, every 5 minutes", async () => {
    const { QUEUES } = await import("./catalog.js");
    expect(QUEUES.find((q) => q.name === "maintenance.proposal_sweep")).toMatchObject({
      scope: "platform",
      source: "schedule",
      cron: "*/5 * * * *",
    });
  });
});

// Phase 95: the nightly platform reports are one more scheduled task. The job itself is tested in modules/ai/platform-job; here only the wiring.
describe("maintenance.platform_reports", () => {
  const build = (withDeps: boolean) => {
    const t = makeJobEnv();
    const repo: MaintenanceRepo = {
      shopsWithDueReservations: () => Promise.resolve([]),
      listShopIds: () => Promise.resolve([]),
      purgeRequestKeys: () => Promise.resolve(0),
    };
    const deadLetters = createDeadLetterService({
      tx: t.env.tx,
      repo: new FakeDeadLetters(t.outboxRepo, t.inboxRepo),
    });
    const calls: string[] = [];
    const platformReports = {
      repo: {
        agentId: () => {
          calls.push("agent");
          return Promise.resolve(null);
        },
        toDeliver: () => Promise.resolve([]),
        markDelivered: () => Promise.resolve(),
        purge: () => {
          calls.push("purge");
          return Promise.resolve({ reports: 0, runs: 0 });
        },
      },
      source: {} as never,
      store: {} as never,
      narrator: {} as never,
      email: null,
      ownerEmail: null,
      aiDisabled: false,
    };
    const tasks = createMaintenance({
      tx: t.env.tx,
      repo,
      stock: {} as unknown as StockOps,
      inbox: t.inbox,
      outbox: t.outbox,
      deadLetters,
      keyRing: null,
      now: () => new Date("2026-12-08T05:30:00Z"),
      ...(withDeps ? { platformReports } : {}),
    });
    return { tasks, calls };
  };
  it("does nothing, and says so, when it is not wired", async () => {
    expect(
      await build(false).tasks["maintenance.platform_reports"]!({ signal: live(), logger }),
    ).toEqual({ skipped: 1 });
  });
  it("runs the job when wired (here: no active agent, so nothing is made, and the purge still runs)", async () => {
    const { tasks, calls } = build(true);
    expect(await tasks["maintenance.platform_reports"]!({ signal: live(), logger })).toMatchObject({
      planned: 0,
      blocked: 1,
      purgedReports: 0,
    });
    expect(calls).toEqual(["agent", "purge"]);
  });
  it("is a scheduled queue of the catalog, every day at 05:30 UTC, with room for eight model calls", async () => {
    const { QUEUES } = await import("./catalog.js");
    expect(QUEUES.find((q) => q.name === "maintenance.platform_reports")).toMatchObject({
      scope: "platform",
      source: "schedule",
      cron: "30 5 * * *",
      concurrency: 1,
      timeoutSeconds: 1200,
    });
  });
});
