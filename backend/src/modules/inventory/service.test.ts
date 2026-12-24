import { beforeEach, describe, expect, it } from "vitest";
import type { AdjustStockRequest } from "@chatdukan/shared";
import { HttpError } from "../../problem.js";
import { FakeInventoryRepo } from "../../test-support/fake-inventory.js";
import { FakePrivacyEnv } from "../../test-support/fake-privacy.js";
import { createInventoryService } from "./service.js";
import { createStockOps } from "./stock.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER = "11111111-1111-4111-8111-111111111111";
const V1 = "00000000-0000-4000-8000-000000000001";
const KG = "00000000-0000-4000-8000-0000000000aa";
const OLD = "00000000-0000-4000-8000-0000000000c1";
const KEY = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORDER = "10000000-0000-4000-8000-000000000001";

let env: FakePrivacyEnv;
let repo: FakeInventoryRepo;
let svc: ReturnType<typeof createInventoryService>;

const adjust = (over: Partial<AdjustStockRequest> & Pick<AdjustStockRequest, "change">, key = 1) =>
  svc.adjust(
    USER,
    { id: SHOP },
    { variant_id: V1, idempotency_key: KEY(key), reason: "adjustment", ...over },
  );
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof HttpError ? e.code : String(e);
  }
};

beforeEach(() => {
  env = new FakePrivacyEnv();
  repo = new FakeInventoryRepo(env);
  repo.seedVariant(SHOP, V1, { product_name: "Shirt", variant_name: "M" });
  repo.seedVariant(SHOP, KG, { product_name: "Rice", unit_code: "kg", allows_fraction: true });
  repo.seedVariant(SHOP, OLD, { variant_status: "archived" });
  repo.seedVariant(OTHER, V1, { product_name: "Other shop item" });
  svc = createInventoryService({ tx: env.tx, repo });
});

describe("list", () => {
  it("shows a variant nobody counted as not counted, with no stock", async () => {
    const page = await svc.list(USER, { id: SHOP }, { limit: 50, offset: 0 });
    const shirt = page.items.find((i) => i.variant_id === V1);
    expect(shirt).toMatchObject({ counted: false, on_hand: 0, available: 0 });
  });

  it("hides archived variants and other shops", async () => {
    const page = await svc.list(USER, { id: SHOP }, { limit: 50, offset: 0 });
    expect(page.items.map((i) => i.variant_id).sort()).toEqual([KG, V1].sort());
    expect(JSON.stringify(page)).not.toContain("Other shop item");
  });

  it("filters out of stock and searches by name", async () => {
    await adjust({ change: { mode: "set", quantity: 4 } });
    const out = await svc.list(USER, { id: SHOP }, { limit: 50, offset: 0, out_of_stock: true });
    expect(out.items.map((i) => i.variant_id)).toEqual([KG]);
    const found = await svc.list(USER, { id: SHOP }, { limit: 50, offset: 0, q: "shirt" });
    expect(found.items).toHaveLength(1);
  });
});

describe("adjust", () => {
  it("sets the count, writes one ledger row and one audit entry", async () => {
    const r = await adjust({ change: { mode: "set", quantity: 12 }, note: "first count" });
    expect(r.replayed).toBe(false);
    expect(r.item).toMatchObject({ counted: true, on_hand: 12, reserved: 0, available: 12 });
    expect(repo.store.movements).toHaveLength(1);
    expect(repo.store.movements[0]).toMatchObject({
      reason: "adjustment",
      delta_on_hand: 12,
      on_hand_after: 12,
      source: "user",
      note: "first count",
    });
    expect(env.audits.map((a) => a.action)).toEqual(["inventory.adjust"]);
  });

  it("adds and removes with change mode", async () => {
    await adjust({ change: { mode: "set", quantity: 10 } }, 1);
    await adjust({ change: { mode: "change", delta: -3 } }, 2);
    const r = await adjust({ reason: "restock", change: { mode: "change", delta: 5 } }, 3);
    expect(r.item.on_hand).toBe(12);
    expect(repo.store.movements.map((m) => m.delta_on_hand)).toEqual([10, -3, 5]);
  });

  it("the same key twice answers replayed and changes nothing", async () => {
    await adjust({ change: { mode: "change", delta: 5 } }, 7);
    const again = await adjust({ change: { mode: "change", delta: 5 } }, 7);
    expect(again.replayed).toBe(true);
    expect(again.item.on_hand).toBe(5);
    expect(repo.store.movements).toHaveLength(1);
    expect(env.audits).toHaveLength(1);
  });

  it("a key used for another variant is refused", async () => {
    await adjust({ change: { mode: "change", delta: 5 } }, 7);
    expect(
      await code(
        svc.adjust(
          USER,
          { id: SHOP },
          {
            variant_id: KG,
            idempotency_key: KEY(7),
            reason: "adjustment",
            change: { mode: "change", delta: 1 },
          },
        ),
      ),
    ).toBe("idempotency_key_reused");
  });

  it("a count equal to the current number records nothing", async () => {
    await adjust({ change: { mode: "set", quantity: 4 } }, 1);
    const r = await adjust({ change: { mode: "set", quantity: 4 } }, 2);
    expect(r.replayed).toBe(false);
    expect(repo.store.movements).toHaveLength(1);
  });

  it("refuses stock below zero", async () => {
    await adjust({ change: { mode: "set", quantity: 2 } }, 1);
    expect(await code(adjust({ change: { mode: "change", delta: -3 } }, 2))).toBe("negative_stock");
  });

  it("refuses to go below what orders hold", async () => {
    await adjust({ change: { mode: "set", quantity: 5 } }, 1);
    await env.tx.inShopTx(USER, SHOP, (q) =>
      createStockOps(repo).reserve(q, SHOP, {
        orderId: ORDER,
        lines: [{ variantId: V1, quantity: 4 }],
        expiresAt: null,
        actor: { source: "system" },
      }),
    );
    expect(await code(adjust({ change: { mode: "set", quantity: 3 } }, 2))).toBe("below_reserved");
    const ok = await adjust({ change: { mode: "set", quantity: 4 } }, 3);
    expect(ok.item).toMatchObject({ on_hand: 4, reserved: 4, available: 0 });
  });

  it("a restock must add", async () => {
    await adjust({ change: { mode: "set", quantity: 5 } }, 1);
    expect(
      await code(adjust({ reason: "restock", change: { mode: "change", delta: -1 } }, 2)),
    ).toBe("restock_must_add");
  });

  it("whole units only for pieces, fractions for kilograms", async () => {
    expect(await code(adjust({ change: { mode: "set", quantity: 1.5 } }, 1))).toBe(
      "fraction_not_allowed",
    );
    const r = await svc.adjust(
      USER,
      { id: SHOP },
      {
        variant_id: KG,
        idempotency_key: KEY(2),
        reason: "adjustment",
        change: { mode: "set", quantity: 2.25 },
      },
    );
    expect(r.item.on_hand).toBe(2.25);
  });

  it("does not add 0.1 and 0.2 into 0.30000000000000004", async () => {
    await svc.adjust(
      USER,
      { id: SHOP },
      {
        variant_id: KG,
        idempotency_key: KEY(1),
        reason: "adjustment",
        change: { mode: "change", delta: 0.1 },
      },
    );
    const r = await svc.adjust(
      USER,
      { id: SHOP },
      {
        variant_id: KG,
        idempotency_key: KEY(2),
        reason: "adjustment",
        change: { mode: "change", delta: 0.2 },
      },
    );
    expect(r.item.on_hand).toBe(0.3);
  });

  it("refuses an archived variant and a variant of another shop", async () => {
    expect(
      await code(
        svc.adjust(
          USER,
          { id: SHOP },
          {
            variant_id: OLD,
            idempotency_key: KEY(1),
            reason: "adjustment",
            change: { mode: "set", quantity: 1 },
          },
        ),
      ),
    ).toBe("variant_archived");
    expect(
      await code(
        svc.adjust(
          USER,
          { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" },
          {
            variant_id: V1,
            idempotency_key: KEY(2),
            reason: "adjustment",
            change: { mode: "set", quantity: 1 },
          },
        ),
      ),
    ).toBe("variant_not_found");
  });

  it("a failed audit write undoes the stock change (no change without a record)", async () => {
    env.failAudit = true;
    await expect(adjust({ change: { mode: "set", quantity: 9 } })).rejects.toThrow();
    expect(
      repo.store.levels.find((l) => l.variant_id === V1 && l.shop_id === SHOP)?.on_hand ?? 0,
    ).toBe(0);
    expect(repo.store.movements).toHaveLength(0);
  });

  it("never changes the other shop's stock for the same variant id", async () => {
    await adjust({ change: { mode: "set", quantity: 9 } });
    expect(repo.store.levels.filter((l) => l.shop_id === OTHER)).toHaveLength(0);
  });
});

describe("movements", () => {
  it("lists the ledger newest first, and answers 404 for another shop's variant", async () => {
    await adjust({ change: { mode: "set", quantity: 3 } }, 1);
    await adjust({ change: { mode: "change", delta: 2 } }, 2);
    const page = await svc.movements(USER, { id: SHOP }, V1, { limit: 50, offset: 0 });
    expect(page.movements.map((m) => m.delta_on_hand)).toEqual([2, 3]);
    expect(page.total).toBe(2);
    expect(
      await code(
        svc.movements(USER, { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }, V1, {
          limit: 50,
          offset: 0,
        }),
      ),
    ).toBe("variant_not_found");
  });
});
