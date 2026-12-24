import { describe, expect, it } from "vitest";
import {
  ADDRESS,
  CUSTOMER,
  SHOP,
  USER,
  V1,
  V2,
  makeFake,
  variant,
} from "./fake-repo.test-support.js";
import { createOrdersService, mapOrderDbError } from "./service.js";
import { HttpError } from "../../problem.js";

// Phase 100: the order service with an in-memory repo. The SQL and the trigger are tested in supabase/tests/orders.sql.
const body = (over: Record<string, unknown> = {}) => ({
  customerId: CUSTOMER,
  idempotencyKey: "key-0000001",
  lines: [
    { variantId: V1, quantity: 2 },
    { variantId: V2, quantity: 3 },
  ],
  addressId: ADDRESS,
  ...over,
});
const svc = (f = makeFake()) => ({ f, s: createOrdersService({ tx: f.tx, repo: f.repo }) });
const status = async (p: Promise<unknown>): Promise<number | string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof HttpError ? e.status : "other";
  }
};
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof HttpError ? e.code : "other";
  }
};

describe("createDraft", () => {
  it("prices from the catalog, copies the address and customer, writes items and one audit row", async () => {
    const { f, s } = svc();
    const r = await s.createDraft(USER, { id: SHOP }, body());
    expect(r.created).toBe(true);
    expect(r.order).toMatchObject({
      status: "draft",
      currency: "PKR",
      subtotalMinor: 5300,
      totalMinor: 5300,
      version: 1,
      placedByType: "merchant",
      orderNumber: 1,
    });
    expect(r.order.items).toHaveLength(2);
    expect(r.order.shippingAddress).toMatchObject({ city: "Lahore" });
    expect(r.order.customerSnapshot).toEqual({ name: "Ayesha", phone: "+923001234567" });
    expect(f.state.audits.map((a) => a.action)).toEqual(["order.create"]);
  });
  it("a price in the request is refused: only the catalog sets prices", async () => {
    const { s } = svc();
    expect(
      await status(
        s.createDraft(
          USER,
          { id: SHOP },
          body({ lines: [{ variantId: V1, quantity: 1, unitPriceMinor: 1 }] }),
        ),
      ),
    ).toBe(422);
    expect(await status(s.createDraft(USER, { id: SHOP }, body({ totalMinor: 1 })))).toBe(422);
    expect(await status(s.createDraft(USER, { id: SHOP }, body({ status: "accepted" })))).toBe(422);
    expect(await status(s.createDraft(USER, { id: SHOP }, body({ placedByType: "ai" })))).toBe(422);
  });
  it("discount and delivery fee are applied; a discount above the subtotal is refused with the pricing code", async () => {
    const { s } = svc();
    const r = await s.createDraft(
      USER,
      { id: SHOP },
      body({ discountMinor: 300, deliveryFeeMinor: 200 }),
    );
    expect(r.order.totalMinor).toBe(5300 - 300 + 200);
    await expect(
      s.createDraft(
        USER,
        { id: SHOP },
        body({ idempotencyKey: "key-0000002", discountMinor: 999_999 }),
      ),
    ).rejects.toMatchObject({
      status: 422,
      code: "order_not_valid",
      errors: [{ path: "order", message: "discount_exceeds_subtotal" }],
    });
  });
  it("a repeated request answers with the same order and creates nothing; the same key for another order is a 409", async () => {
    const { f, s } = svc();
    const a = await s.createDraft(USER, { id: SHOP }, body());
    const b = await s.createDraft(USER, { id: SHOP }, body());
    expect(b).toMatchObject({ created: false, order: { id: a.order.id } });
    expect(f.state.orders.size).toBe(1);
    expect(f.state.audits).toHaveLength(1);
    expect(
      await code(
        s.createDraft(USER, { id: SHOP }, body({ lines: [{ variantId: V1, quantity: 9 }] })),
      ),
    ).toBe("idempotency_conflict");
  });
  it("an unknown, archived or too small variant is a 422 with the variant named", async () => {
    const f = makeFake({
      variants: [variant(V1, 2500, { sellable: false }), variant(V2, 100, { minQuantity: 5 })],
    });
    const { s } = svc(f);
    await expect(
      s.createDraft(
        USER,
        { id: SHOP },
        body({
          lines: [
            { variantId: V1, quantity: 1 },
            { variantId: V2, quantity: 1 },
            { variantId: "e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1", quantity: 1 },
          ],
        }),
      ),
    ).rejects.toMatchObject({
      status: 422,
      errors: [
        { path: V1, message: "not_sellable" },
        { path: V2, message: "bad_quantity" },
        { path: "e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1", message: "unknown_variant" },
      ],
    });
  });
  it("an erased or unknown customer, or an address of someone else, is a 422", async () => {
    expect(
      await code(svc(makeFake({ customer: null })).s.createDraft(USER, { id: SHOP }, body())),
    ).toBe("customer_not_found");
    expect(
      await code(
        svc(makeFake({ customer: { anonymized: true } })).s.createDraft(USER, { id: SHOP }, body()),
      ),
    ).toBe("customer_not_found");
    expect(
      await code(svc(makeFake({ address: false })).s.createDraft(USER, { id: SHOP }, body())),
    ).toBe("address_not_found");
  });
  it("a pickup or a draft without an address is allowed; the address is needed when it is sent to the customer", async () => {
    const { s } = svc();
    const pick = await s.createDraft(
      USER,
      { id: SHOP },
      body({ idempotencyKey: "key-pickup01", addressId: null, pickup: true }),
    );
    expect(pick.order.shippingAddress).toEqual({ pickup: true });
    const none = await s.createDraft(
      USER,
      { id: SHOP },
      body({ idempotencyKey: "key-noaddr01", addressId: null }),
    );
    expect(none.order.shippingAddress).toEqual({});
    expect(
      await code(
        s.submitForConfirmation(USER, { id: SHOP }, none.order.id, { expectedVersion: 1 }),
      ),
    ).toBe("delivery_details_missing");
  });
  it("bad input is a 422 before anything is read", async () => {
    const { f, s } = svc();
    for (const b of [
      null,
      {},
      body({ idempotencyKey: "short" }),
      body({ lines: [] }),
      body({ customerId: "x" }),
      body({ lines: [{ variantId: V1, quantity: 0 }] }),
      body({ lines: [{ variantId: V1, quantity: 1.5 }] }),
    ])
      expect(await status(s.createDraft(USER, { id: SHOP }, b))).toBe(422);
    expect(f.state.calls).toEqual([]);
  });
});

describe("submitForConfirmation", () => {
  const draft = async (f = makeFake()) => {
    const { s } = svc(f);
    const { order } = await s.createDraft(USER, { id: SHOP }, body());
    return { s, f, order };
  };
  it("moves a draft to awaiting_confirmation, adds 1 to the version, locks the row and audits", async () => {
    const { s, f, order } = await draft();
    const r = await s.submitForConfirmation(USER, { id: SHOP }, order.id, { expectedVersion: 1 });
    expect(r.order).toMatchObject({
      status: "awaiting_confirmation",
      version: 2,
      totalMinor: 5300,
    });
    expect(r.priceChanged).toBe(false);
    expect(f.state.calls).toContain("get:lock");
    expect(f.state.calls).not.toContain("replaceItems");
    expect(f.state.audits.map((a) => a.action)).toEqual(["order.create", "order.submit"]);
  });
  it("auto mode within the limit says the confirmation goes straight to accepted; over the limit or approval mode goes to the merchant", async () => {
    expect(
      (
        await (
          await draft()
        ).s.submitForConfirmation(USER, { id: SHOP }, "00000000-0000-4000-8000-000000000001", {
          expectedVersion: 1,
        })
      ).confirmationPath,
    ).toBe("accepted");
    const over = await draft(
      makeFake({ settings: { currency: "PKR", orderMode: "automatic", autoLimitMinor: 5299 } }),
    );
    expect(
      (
        await over.s.submitForConfirmation(USER, { id: SHOP }, over.order.id, {
          expectedVersion: 1,
        })
      ).confirmationPath,
    ).toBe("awaiting_approval");
    const appr = await draft(
      makeFake({ settings: { currency: "PKR", orderMode: "approval", autoLimitMinor: null } }),
    );
    expect(
      (
        await appr.s.submitForConfirmation(USER, { id: SHOP }, appr.order.id, {
          expectedVersion: 1,
        })
      ).confirmationPath,
    ).toBe("awaiting_approval");
  });
  it("a price that changed while it was a draft is found, the items and total are recalculated, and the caller is told", async () => {
    const { s, f, order } = await draft();
    f.state.variants.set(V1, variant(V1, 3000));
    const r = await s.submitForConfirmation(USER, { id: SHOP }, order.id, { expectedVersion: 1 });
    expect(r.priceChanged).toBe(true);
    expect(r.order.totalMinor).toBe(3000 * 2 + 300);
    expect(r.order.items.find((i) => i.variantId === V1)?.unitPriceMinor).toBe(3000);
    expect(f.state.calls).toContain("replaceItems");
  });
  it("an item that is no longer sold stops the submission with the variant named", async () => {
    const { s, f, order } = await draft();
    f.state.variants.set(V2, variant(V2, 100, { sellable: false }));
    await expect(
      s.submitForConfirmation(USER, { id: SHOP }, order.id, { expectedVersion: 1 }),
    ).rejects.toMatchObject({ status: 422, errors: [{ path: V2, message: "not_sellable" }] });
    expect(f.state.orders.get(order.id)?.status).toBe("draft");
  });
  it("a wrong version, an order that is not a draft, an unknown or odd id", async () => {
    const { s, order } = await draft();
    expect(
      await code(s.submitForConfirmation(USER, { id: SHOP }, order.id, { expectedVersion: 7 })),
    ).toBe("version_conflict");
    await s.submitForConfirmation(USER, { id: SHOP }, order.id, { expectedVersion: 1 });
    await expect(
      s.submitForConfirmation(USER, { id: SHOP }, order.id, { expectedVersion: 2 }),
    ).rejects.toMatchObject({
      status: 409,
      code: "invalid_transition",
      message: "Allowed next states: awaiting_approval, accepted, cancelled",
    });
    expect(
      await status(
        s.submitForConfirmation(USER, { id: SHOP }, "00000000-0000-4000-8000-0000000000ff", {
          expectedVersion: 1,
        }),
      ),
    ).toBe(404);
    expect(
      await status(s.submitForConfirmation(USER, { id: SHOP }, "../x", { expectedVersion: 1 })),
    ).toBe(404);
    expect(
      await status(s.submitForConfirmation(USER, { id: SHOP }, order.id, { expectedVersion: 0 })),
    ).toBe(422);
    expect(
      await status(
        s.submitForConfirmation(USER, { id: SHOP }, order.id, {
          expectedVersion: 1,
          status: "accepted",
        }),
      ),
    ).toBe(422);
  });
});

describe("get and database refusals", () => {
  it("get returns the order with its items; an unknown or odd id is a 404", async () => {
    const f = makeFake();
    const { s } = svc(f);
    const { order } = await s.createDraft(USER, { id: SHOP }, body());
    expect((await s.get(USER, { id: SHOP }, order.id)).items).toHaveLength(2);
    expect(await status(s.get(USER, { id: SHOP }, "00000000-0000-4000-8000-0000000000ff"))).toBe(
      404,
    );
    expect(await status(s.get(USER, { id: SHOP }, "nope"))).toBe(404);
  });
  it("the refusals of the trigger and the policies become clear answers; anything else is passed on", () => {
    const e = (code: string) => Object.assign(new Error("db"), { code });
    const st = (c: string) => (mapOrderDbError(e(c)) as HttpError).status;
    expect([
      st("42501"),
      st("CD090"),
      st("CD084"),
      st("CD088"),
      st("CD085"),
      st("23505"),
      st("CD086"),
      st("23503"),
      st("23514"),
    ]).toEqual([403, 403, 409, 409, 409, 409, 409, 422, 422]);
    const plain = new Error("plain");
    expect(mapOrderDbError(plain)).toBe(plain);
    expect(mapOrderDbError(e("XX000"))).toBeInstanceOf(Error);
  });
});
