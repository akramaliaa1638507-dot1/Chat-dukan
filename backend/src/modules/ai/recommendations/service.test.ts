import { describe, expect, it } from "vitest";
import { HttpError } from "../../../problem.js";
import {
  NOW,
  ORDER,
  OTHER_SHOP,
  PAY,
  REC,
  REC_DISMISSED,
  REC_OTHER_KIND,
  REC_OTHER_SHOP,
  SHOP,
  USER,
  makeFake,
} from "./fake-repo.test-support.js";
import { createRecommendationsService, mapRecommendationDbError } from "./service.js";

// Phase 124: the recommendations service with an in-memory repo and a stand-in for the refund service. The SQL and the trigger are tested in supabase/tests/ai_recommendation_decisions.sql.
const svc = () => {
  const f = makeFake();
  return { f, s: createRecommendationsService({ tx: f.tx, repo: f.repo, refunds: f.refunds }) };
};
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof HttpError ? e.code : "other";
  }
};
const KEY = "convert-key-0001";

describe("list and get", () => {
  it("lists the open ones of the shop by default, never another shop's, and narrows by order or payment", async () => {
    const { s } = svc();
    expect((await s.list(USER, SHOP, {})).map((r) => r.id)).toEqual([REC, REC_OTHER_KIND]);
    expect((await s.list(USER, SHOP, { status: "dismissed" })).map((r) => r.id)).toEqual([
      REC_DISMISSED,
    ]);
    expect((await s.list(USER, SHOP, { orderId: ORDER })).map((r) => r.id)).toEqual([REC]);
    expect((await s.list(USER, SHOP, { paymentId: PAY, limit: 1 })).map((r) => r.id)).toEqual([
      REC,
    ]);
    expect(await s.list(USER, OTHER_SHOP, { status: "dismissed" })).toEqual([]);
  });
  it("a bad id is a plain 404 and so is the recommendation of another shop", async () => {
    const { s } = svc();
    expect(await code(s.get(USER, SHOP, "not-an-id"))).toBe("recommendation_not_found");
    expect(await code(s.get(USER, SHOP, REC_OTHER_SHOP))).toBe("recommendation_not_found");
    expect(await code(s.list(USER, SHOP, { orderId: "x" }))).toBe("recommendation_not_found");
    expect((await s.get(USER, SHOP, REC)).suggestedAmountMinor).toBe(5000);
  });
});

describe("dismiss", () => {
  it("moves open to dismissed with the reason code, bumps the version and writes one audit row", async () => {
    const { f, s } = svc();
    const r = await s.dismiss(USER, SHOP, REC, { expectedVersion: 1, reasonCode: "not_needed" });
    expect(r).toMatchObject({
      status: "dismissed",
      statusReason: "not_needed",
      version: 2,
      decidedAt: NOW,
    });
    expect(f.state.audits).toEqual(["ai_recommendation.dismiss"]);
    expect(f.state.openCalls).toEqual([]);
  });
  it("a wrong version is a 409, an already decided one is closed, another shop's is a 404", async () => {
    const { s } = svc();
    expect(await code(s.dismiss(USER, SHOP, REC, { expectedVersion: 7 }))).toBe("version_conflict");
    expect(await code(s.dismiss(USER, SHOP, REC_DISMISSED, { expectedVersion: 2 }))).toBe(
      "recommendation_closed",
    );
    expect(await code(s.dismiss(USER, SHOP, REC_OTHER_SHOP, { expectedVersion: 1 }))).toBe(
      "recommendation_not_found",
    );
  });
  it("two people cannot both decide: the second one finds it closed", async () => {
    const { s } = svc();
    await s.dismiss(USER, SHOP, REC, { expectedVersion: 1 });
    expect(await code(s.dismiss(USER, SHOP, REC, { expectedVersion: 1 }))).toBe(
      "recommendation_closed",
    );
  });
});

describe("convert", () => {
  it("opens a refund request in the person's name with the suggested amount and the recommendation's reason, then marks it converted", async () => {
    const { f, s } = svc();
    const r = await s.convert(USER, SHOP, REC, { expectedVersion: 1, idempotencyKey: KEY });
    expect(f.state.openCalls).toEqual([
      {
        by: { kind: "merchant", userId: USER },
        shopId: SHOP,
        paymentId: PAY,
        body: {
          amountMinor: 5000,
          reasonCode: "order_cancelled_after_payment",
          idempotencyKey: KEY,
        },
      },
    ]);
    expect(r.created).toBe(true);
    expect(r.refund).toMatchObject({
      status: "requested",
      requestedBy: "merchant",
      amountMinor: 5000,
    });
    expect(r.recommendation).toMatchObject({
      status: "converted",
      convertedToId: r.refund.id,
      version: 2,
    });
    expect(f.state.audits).toEqual(["ai_recommendation.convert"]);
  });
  it("a person may ask for less and may change the reason, never more than the recommendation allowed", async () => {
    const { f, s } = svc();
    const r = await s.convert(USER, SHOP, REC, {
      expectedVersion: 1,
      amountMinor: 2500,
      reasonCode: "goodwill",
      idempotencyKey: KEY,
    });
    expect(r.refund).toMatchObject({ amountMinor: 2500, reasonCode: "goodwill" });
    expect(f.state.openCalls[0]?.body).toMatchObject({ amountMinor: 2500, reasonCode: "goodwill" });
    const g = svc();
    expect(
      await code(
        g.s.convert(USER, SHOP, REC, {
          expectedVersion: 1,
          amountMinor: 5001,
          idempotencyKey: KEY,
        }),
      ),
    ).toBe("amount_too_high");
    expect(g.f.state.openCalls).toEqual([]);
  });
  it("a closed, a changed or a non-refund recommendation makes no refund request", async () => {
    const { f, s } = svc();
    expect(
      await code(s.convert(USER, SHOP, REC_DISMISSED, { expectedVersion: 2, idempotencyKey: KEY })),
    ).toBe("recommendation_closed");
    expect(
      await code(s.convert(USER, SHOP, REC, { expectedVersion: 3, idempotencyKey: KEY })),
    ).toBe("version_conflict");
    expect(
      await code(
        s.convert(USER, SHOP, REC_OTHER_KIND, { expectedVersion: 1, idempotencyKey: KEY }),
      ),
    ).toBe("recommendation_not_convertible");
    expect(
      await code(
        s.convert(USER, SHOP, REC_OTHER_SHOP, { expectedVersion: 1, idempotencyKey: KEY }),
      ),
    ).toBe("recommendation_not_found");
    expect(f.state.openCalls).toEqual([]);
  });
  it("a refusal of the refund service leaves the recommendation open", async () => {
    const f = makeFake();
    const s = createRecommendationsService({
      tx: f.tx,
      repo: f.repo,
      refunds: {
        open: async () => {
          throw new HttpError(409, "payment_not_paid", "Only a paid payment can be refunded");
        },
      },
    });
    expect(
      await code(s.convert(USER, SHOP, REC, { expectedVersion: 1, idempotencyKey: KEY })),
    ).toBe("payment_not_paid");
    expect((await s.get(USER, SHOP, REC)).status).toBe("open");
    expect(f.state.audits).toEqual([]);
  });
  it("a lost second step is repaired by repeating the same call: the same request comes back and the mark is made", async () => {
    const { f, s } = svc();
    f.state.failConvertOnce = true;
    expect(
      await code(s.convert(USER, SHOP, REC, { expectedVersion: 1, idempotencyKey: KEY })),
    ).toBe("version_conflict");
    expect(f.state.refunds.size).toBe(1);
    const again = await s.convert(USER, SHOP, REC, { expectedVersion: 1, idempotencyKey: KEY });
    expect(again.created).toBe(false);
    expect(f.state.refunds.size).toBe(1);
    expect(again.recommendation).toMatchObject({
      status: "converted",
      convertedToId: again.refund.id,
    });
  });
  it("another key for the same recommendation after it was converted is refused as closed, so a second request is never made", async () => {
    const { f, s } = svc();
    await s.convert(USER, SHOP, REC, { expectedVersion: 1, idempotencyKey: KEY });
    expect(
      await code(
        s.convert(USER, SHOP, REC, { expectedVersion: 2, idempotencyKey: "convert-key-0002" }),
      ),
    ).toBe("recommendation_closed");
    expect(f.state.refunds.size).toBe(1);
  });
});

describe("only people decide", () => {
  it("every call runs in a shop transaction of the person; the stand-in refuses a job or an agent transaction", async () => {
    const { f, s } = svc();
    await s.list(USER, SHOP, {});
    await s.dismiss(USER, SHOP, REC, { expectedVersion: 1 });
    expect(new Set(f.state.txKinds)).toEqual(new Set(["shop"]));
  });
  it("the refusals of migration 52 become clear answers", () => {
    const status = (c: string): number | undefined => {
      const e = mapRecommendationDbError({ code: c });
      return e instanceof HttpError ? e.status : undefined;
    };
    expect([
      status("42501"),
      status("CD140"),
      status("CD138"),
      status("CD139"),
      status("CD141"),
      status("23514"),
    ]).toEqual([403, 403, 409, 409, 409, 422]);
    const other = new Error("boom");
    expect(mapRecommendationDbError(other)).toBe(other);
  });
});
