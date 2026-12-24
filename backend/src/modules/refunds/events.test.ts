import { describe, expect, it } from "vitest";
import { RetryLaterError } from "../../jobs/errors.js";
import type { OutboxHandler } from "../../jobs/registry.js";
import { HttpError } from "../../problem.js";
import { combineOutboxHandlers, createOrderCancelledRefundHandler } from "./events.js";

// Phase 114: the refund side of `order.cancelled`.
const ORDER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ctx = (payload: Record<string, unknown>) =>
  ({ shopId: SHOP, event: { id: "e1", payload } }) as unknown as Parameters<OutboxHandler>[0];

describe("order cancelled refund handler", () => {
  it("asks for the refund requests of the order in the event's shop", async () => {
    const seen: string[] = [];
    await createOrderCancelledRefundHandler({
      openForCancelledOrder: async (s, o) => {
        seen.push(`${s} ${o}`);
        return { opened: 1 };
      },
    })(ctx({ order_id: ORDER }));
    expect(seen).toEqual([`${SHOP} ${ORDER}`]);
  });
  it("ignores an event without a good order id", async () => {
    let n = 0;
    const h = createOrderCancelledRefundHandler({
      openForCancelledOrder: async () => {
        n += 1;
        return { opened: 0 };
      },
    });
    for (const p of [{}, { order_id: 5 }, { order_id: "x" }]) await h(ctx(p));
    expect(n).toBe(0);
  });
  it("a version conflict is tried again later; anything else is thrown as it is", async () => {
    const h = (e: unknown) =>
      createOrderCancelledRefundHandler({
        openForCancelledOrder: async () => {
          throw e;
        },
      })(ctx({ order_id: ORDER }));
    await expect(h(new HttpError(409, "version_conflict", "x"))).rejects.toBeInstanceOf(
      RetryLaterError,
    );
    const boom = new Error("boom");
    await expect(h(boom)).rejects.toBe(boom);
  });
  it("combined handlers run in order and the first failure stops the rest", async () => {
    const log: string[] = [];
    await combineOutboxHandlers(
      async () => {
        log.push("a");
      },
      async () => {
        log.push("b");
      },
    )(ctx({}));
    expect(log).toEqual(["a", "b"]);
    const log2: string[] = [];
    await expect(
      combineOutboxHandlers(
        async () => {
          throw new Error("x");
        },
        async () => {
          log2.push("b");
        },
      )(ctx({})),
    ).rejects.toThrow("x");
    expect(log2).toEqual([]);
  });
});
