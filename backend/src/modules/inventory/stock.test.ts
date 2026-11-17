import { beforeEach, describe, expect, it } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { FakeInventoryRepo } from "../../test-support/fake-inventory.js";
import { FakePrivacyEnv } from "../../test-support/fake-privacy.js";
import {
  NotSellableError,
  ReservationConflictError,
  StockShortError,
  createStockOps,
} from "./stock.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_SHOP = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const V1 = "00000000-0000-4000-8000-000000000001";
const V2 = "00000000-0000-4000-8000-000000000002";
const KG = "00000000-0000-4000-8000-0000000000aa";
const ORDER_1 = "10000000-0000-4000-8000-000000000001";
const ORDER_2 = "10000000-0000-4000-8000-000000000002";
const SYSTEM = { source: "system" as const };

let env: FakePrivacyEnv;
let repo: FakeInventoryRepo;
const ops = () => createStockOps(repo);
/** Runs work in a transaction of the fake environment: a thrown error rolls everything back, as a real transaction does. */
const inTx = <T>(fn: (q: Queryable) => Promise<T>) => env.tx.inShopTx("u", SHOP, fn);

async function stock(variantId: string, qty: number, shop = SHOP): Promise<void> {
  await repo.ensureLevel({ query: () => Promise.reject(new Error("unused")) }, shop, variantId);
  await repo.setOnHand({ query: () => Promise.reject(new Error("unused")) }, shop, variantId, qty);
  await repo.insertMovement({ query: () => Promise.reject(new Error("unused")) }, shop, {
    variantId,
    reason: "restock",
    deltaOnHand: qty,
    deltaReserved: 0,
    onHandAfter: qty,
    reservedAfter: 0,
    source: "user",
    idempotencyKey: `seed:${shop}:${variantId}:${qty}`,
  });
}
const level = (variantId: string, shop = SHOP) =>
  repo.store.levels.find((l) => l.shop_id === shop && l.variant_id === variantId);

beforeEach(async () => {
  env = new FakePrivacyEnv();
  repo = new FakeInventoryRepo(env);
  repo.seedVariant(SHOP, V1);
  repo.seedVariant(SHOP, V2);
  repo.seedVariant(SHOP, KG, { unit_code: "kg", allows_fraction: true });
  repo.seedVariant(OTHER_SHOP, V1);
  await stock(V1, 5);
  await stock(V2, 3);
  await stock(KG, 10);
  await stock(V1, 5, OTHER_SHOP);
});

describe("reserve", () => {
  it("holds stock: reserved goes up, available goes down, one reservation and one ledger row", async () => {
    const r = await inTx((q) =>
      ops().reserve(q, SHOP, {
        orderId: ORDER_1,
        lines: [{ variantId: V1, quantity: 2 }],
        expiresAt: null,
        actor: SYSTEM,
      }),
    );
    expect(r).toHaveLength(1);
    expect(level(V1)).toMatchObject({ on_hand: 5, reserved: 2 });
    expect(repo.store.movements.filter((m) => m.reason === "reserve")).toHaveLength(1);
  });

  it("refuses to hold more than is available and says which line is short", async () => {
    const err = await inTx((q) =>
      ops().reserve(q, SHOP, {
        orderId: ORDER_1,
        lines: [{ variantId: V1, quantity: 6 }],
        expiresAt: null,
        actor: SYSTEM,
      }),
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(StockShortError);
    expect((err as StockShortError).shortages).toEqual([
      { variant_id: V1, requested: 6, available: 5 },
    ]);
    expect(level(V1)).toMatchObject({ reserved: 0 });
  });

  it("rolls back lines handled before a short line (all or nothing)", async () => {
    await inTx((q) =>
      ops().reserve(q, SHOP, {
        orderId: ORDER_1,
        lines: [
          { variantId: V1, quantity: 1 },
          { variantId: V2, quantity: 99 },
        ],
        expiresAt: null,
        actor: SYSTEM,
      }),
    ).catch(() => undefined);
    expect(level(V1)?.reserved).toBe(0);
    expect(repo.store.reservations).toHaveLength(0);
  });

  it("reports every short line, not only the first", async () => {
    const err = await inTx((q) =>
      ops().reserve(q, SHOP, {
        orderId: ORDER_1,
        lines: [
          { variantId: V1, quantity: 9 },
          { variantId: V2, quantity: 9 },
        ],
        expiresAt: null,
        actor: SYSTEM,
      }),
    ).catch((e: unknown) => e);
    expect((err as StockShortError).shortages.map((s) => s.variant_id).sort()).toEqual([V1, V2]);
  });

  it("the same request twice (a retry) changes nothing the second time", async () => {
    const input = {
      orderId: ORDER_1,
      lines: [{ variantId: V1, quantity: 2 }],
      expiresAt: null,
      actor: SYSTEM,
    };
    const a = await inTx((q) => ops().reserve(q, SHOP, input));
    const b = await inTx((q) => ops().reserve(q, SHOP, input));
    expect(b[0]?.id).toBe(a[0]?.id);
    expect(level(V1)?.reserved).toBe(2);
    expect(repo.store.movements.filter((m) => m.reason === "reserve")).toHaveLength(1);
  });

  it("a different quantity for the same order and variant is a conflict, not a silent change", async () => {
    await inTx((q) =>
      ops().reserve(q, SHOP, {
        orderId: ORDER_1,
        lines: [{ variantId: V1, quantity: 2 }],
        expiresAt: null,
        actor: SYSTEM,
      }),
    );
    await expect(
      inTx((q) =>
        ops().reserve(q, SHOP, {
          orderId: ORDER_1,
          lines: [{ variantId: V1, quantity: 3 }],
          expiresAt: null,
          actor: SYSTEM,
        }),
      ),
    ).rejects.toBeInstanceOf(ReservationConflictError);
  });

  it("adds up two lines of the same variant into one hold", async () => {
    await inTx((q) =>
      ops().reserve(q, SHOP, {
        orderId: ORDER_1,
        lines: [
          { variantId: V1, quantity: 1 },
          { variantId: V1, quantity: 2 },
        ],
        expiresAt: null,
        actor: SYSTEM,
      }),
    );
    expect(repo.store.reservations).toHaveLength(1);
    expect(level(V1)?.reserved).toBe(3);
  });

  it("two orders cannot both take the last unit", async () => {
    await inTx((q) =>
      ops().reserve(q, SHOP, {
        orderId: ORDER_1,
        lines: [{ variantId: V2, quantity: 3 }],
        expiresAt: null,
        actor: SYSTEM,
      }),
    );
    await expect(
      inTx((q) =>
        ops().reserve(q, SHOP, {
          orderId: ORDER_2,
          lines: [{ variantId: V2, quantity: 1 }],
          expiresAt: null,
          actor: SYSTEM,
        }),
      ),
    ).rejects.toBeInstanceOf(StockShortError);
  });

  it("a variant that was never counted has no stock", async () => {
    repo.seedVariant(SHOP, "00000000-0000-4000-8000-0000000000bb");
    const err = await inTx((q) =>
      ops().reserve(q, SHOP, {
        orderId: ORDER_1,
        lines: [{ variantId: "00000000-0000-4000-8000-0000000000bb", quantity: 1 }],
        expiresAt: null,
        actor: SYSTEM,
      }),
    ).catch((e: unknown) => e);
    expect((err as StockShortError).shortages[0]).toMatchObject({ available: 0 });
  });

  it("refuses an archived variant, a draft product and an unknown variant", async () => {
    repo.seedVariant(SHOP, "00000000-0000-4000-8000-0000000000c1", { variant_status: "archived" });
    repo.seedVariant(SHOP, "00000000-0000-4000-8000-0000000000c2", { product_status: "draft" });
    for (const id of [
      "00000000-0000-4000-8000-0000000000c1",
      "00000000-0000-4000-8000-0000000000c2",
      "00000000-0000-4000-8000-0000000000ff",
    ]) {
      await expect(
        inTx((q) =>
          ops().reserve(q, SHOP, {
            orderId: ORDER_1,
            lines: [{ variantId: id, quantity: 1 }],
            expiresAt: null,
            actor: SYSTEM,
          }),
        ),
      ).rejects.toBeInstanceOf(NotSellableError);
    }
  });

  it("holds fractions of a kilogram, and the sum stays exact", async () => {
    await inTx((q) =>
      ops().reserve(q, SHOP, {
        orderId: ORDER_1,
        lines: [{ variantId: KG, quantity: 0.1 }],
        expiresAt: null,
        actor: SYSTEM,
      }),
    );
    await inTx((q) =>
      ops().reserve(q, SHOP, {
        orderId: ORDER_2,
        lines: [{ variantId: KG, quantity: 0.2 }],
        expiresAt: null,
        actor: SYSTEM,
      }),
    );
    expect(level(KG)?.reserved).toBe(0.3);
  });

  it("never touches another shop's stock, even for the same variant id", async () => {
    await inTx((q) =>
      ops().reserve(q, SHOP, {
        orderId: ORDER_1,
        lines: [{ variantId: V1, quantity: 5 }],
        expiresAt: null,
        actor: SYSTEM,
      }),
    );
    expect(level(V1, OTHER_SHOP)).toMatchObject({ on_hand: 5, reserved: 0 });
  });
});

describe("release, commit and expiry (each exactly once)", () => {
  const hold = (order = ORDER_1, expiresAt: Date | null = null) =>
    inTx((q) =>
      ops().reserve(q, SHOP, {
        orderId: order,
        lines: [
          { variantId: V1, quantity: 2 },
          { variantId: V2, quantity: 1 },
        ],
        expiresAt,
        actor: SYSTEM,
      }),
    );

  it("release gives the stock back, once", async () => {
    await hold();
    const first = await inTx((q) =>
      ops().release(q, SHOP, { orderId: ORDER_1, reason: "customer cancelled", actor: SYSTEM }),
    );
    const second = await inTx((q) =>
      ops().release(q, SHOP, { orderId: ORDER_1, reason: "customer cancelled", actor: SYSTEM }),
    );
    expect(first).toHaveLength(2);
    expect(second).toHaveLength(0);
    expect(level(V1)).toMatchObject({ on_hand: 5, reserved: 0 });
    expect(repo.store.movements.filter((m) => m.reason === "release")).toHaveLength(2);
  });

  it("commit turns the hold into a sale: on_hand goes down, once", async () => {
    await hold();
    const first = await inTx((q) => ops().commit(q, SHOP, { orderId: ORDER_1, actor: SYSTEM }));
    const second = await inTx((q) => ops().commit(q, SHOP, { orderId: ORDER_1, actor: SYSTEM }));
    expect(first).toHaveLength(2);
    expect(second).toHaveLength(0);
    expect(level(V1)).toMatchObject({ on_hand: 3, reserved: 0 });
    expect(level(V2)).toMatchObject({ on_hand: 2, reserved: 0 });
  });

  it("a sold order cannot be released afterwards (the stock is gone, not held)", async () => {
    await hold();
    await inTx((q) => ops().commit(q, SHOP, { orderId: ORDER_1, actor: SYSTEM }));
    expect(
      await inTx((q) =>
        ops().release(q, SHOP, { orderId: ORDER_1, reason: "late cancel", actor: SYSTEM }),
      ),
    ).toHaveLength(0);
    expect(level(V1)?.on_hand).toBe(3);
  });

  it("expiry gives back only holds whose time ran out", async () => {
    await hold(ORDER_1, new Date("2026-11-09T10:00:00Z"));
    await hold(ORDER_2, new Date("2026-11-09T12:00:00Z"));
    const done = await inTx((q) =>
      ops().expireDue(q, SHOP, { now: new Date("2026-11-09T11:00:00Z"), limit: 100 }),
    );
    expect(done.map((r) => r.order_id)).toEqual([ORDER_1, ORDER_1]);
    expect(level(V1)?.reserved).toBe(2); // only the second order still holds stock
    expect(
      repo.store.reservations.filter((r) => r.order_id === ORDER_2 && r.status === "active"),
    ).toHaveLength(2);
  });

  it("running expiry twice expires nothing the second time", async () => {
    await hold(ORDER_1, new Date("2026-11-09T10:00:00Z"));
    await inTx((q) =>
      ops().expireDue(q, SHOP, { now: new Date("2026-11-09T11:00:00Z"), limit: 100 }),
    );
    expect(
      await inTx((q) =>
        ops().expireDue(q, SHOP, { now: new Date("2026-11-09T11:00:00Z"), limit: 100 }),
      ),
    ).toHaveLength(0);
    expect(level(V1)?.reserved).toBe(0);
  });

  it("a hold without a timer never expires", async () => {
    await hold(ORDER_1, null);
    expect(
      await inTx((q) =>
        ops().expireDue(q, SHOP, { now: new Date("2030-01-01T00:00:00Z"), limit: 100 }),
      ),
    ).toHaveLength(0);
  });

  it("an expired hold can be taken again by a new request for the same order", async () => {
    await hold(ORDER_1, new Date("2026-11-09T10:00:00Z"));
    await inTx((q) =>
      ops().expireDue(q, SHOP, { now: new Date("2026-11-09T11:00:00Z"), limit: 100 }),
    );
    const again = await hold(ORDER_1, null);
    expect(again).toHaveLength(2);
    expect(level(V1)?.reserved).toBe(2);
  });
});

describe("ledger and drift", () => {
  it("after any mix of operations the levels agree with the ledger and with the live holds", async () => {
    const ops1 = ops();
    await inTx((q) =>
      ops1.reserve(q, SHOP, {
        orderId: ORDER_1,
        lines: [{ variantId: V1, quantity: 2 }],
        expiresAt: null,
        actor: SYSTEM,
      }),
    );
    await inTx((q) =>
      ops1.reserve(q, SHOP, {
        orderId: ORDER_2,
        lines: [
          { variantId: V1, quantity: 1 },
          { variantId: KG, quantity: 2.5 },
        ],
        expiresAt: null,
        actor: SYSTEM,
      }),
    );
    await inTx((q) => ops1.commit(q, SHOP, { orderId: ORDER_1, actor: SYSTEM }));
    await inTx((q) => ops1.release(q, SHOP, { orderId: ORDER_2, reason: "cancel", actor: SYSTEM }));
    expect(await inTx((q) => ops1.findDrift(q, SHOP))).toEqual([]);
  });

  it("the check reports a level that was changed without a ledger row", async () => {
    level(V1)!.on_hand = 99;
    const drift = await inTx((q) => ops().findDrift(q, SHOP));
    expect(drift).toHaveLength(1);
    expect(drift[0]).toMatchObject({ variant_id: V1, on_hand: 99, ledger_on_hand: 5 });
  });

  it("every movement has a distinct key, so a repeated deduction is impossible", async () => {
    await inTx((q) =>
      ops().reserve(q, SHOP, {
        orderId: ORDER_1,
        lines: [
          { variantId: V1, quantity: 1 },
          { variantId: V2, quantity: 1 },
        ],
        expiresAt: null,
        actor: SYSTEM,
      }),
    );
    await inTx((q) => ops().commit(q, SHOP, { orderId: ORDER_1, actor: SYSTEM }));
    const keys = repo.store.movements.map((m) => m.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
