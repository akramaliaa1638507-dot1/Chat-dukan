import { describe, expect, it } from "vitest";
import { RetryLaterError } from "../../jobs/errors.js";
import { createOutboxHandlerRegistry } from "../../jobs/registry.js";
import type { OutboxJobContext } from "../../jobs/registry.js";
import { HttpError } from "../../problem.js";
import { ORDER_EVENT_TYPES, orderEventAckHandlers } from "../orders/events.js";
import {
  ORDER_CANCELLED_EVENT,
  PAYMENT_PROOF_EVENT,
  createOrderCancelledPaymentHandler,
  createPaymentProofHandler,
  paymentEventHandlers,
  paymentProofEvent,
} from "./events.js";
import { MEDIA, ORDER, SHOP } from "./fake-repo.test-support.js";

// Phase 109: the two payment events with a fake service.
const CONV = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const MSG = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const ctx = (eventType: string, payload: Record<string, unknown>): OutboxJobContext =>
  ({
    shopId: SHOP,
    event: {
      id: "evt-1",
      eventType,
      aggregateType: null,
      aggregateId: null,
      threadKey: null,
      payload,
      attempts: 1,
    },
  }) as unknown as OutboxJobContext;

describe("payment events", () => {
  it("the order events and the payment events are registered together with no type twice and none missing", () => {
    const entries = [
      ...orderEventAckHandlers,
      ...paymentEventHandlers({
        cancelForOrder: async () => ({ cancelled: 0, needsRefund: 0 }),
        recordProofForPicture: async () => ({ recorded: true }),
      }),
    ];
    const reg = createOutboxHandlerRegistry(entries);
    for (const t of ORDER_EVENT_TYPES) expect(reg.get(t), t).toBeDefined();
    expect(reg.get(PAYMENT_PROOF_EVENT)).toBeDefined();
    expect(reg.get(ORDER_CANCELLED_EVENT)?.ai).toBe(false);
    expect(reg.get(PAYMENT_PROOF_EVENT)?.ai).toBe(false);
  });
  it("the proof event carries ids only, one key per message", () => {
    const e = paymentProofEvent(SHOP, CONV, MSG, MEDIA);
    expect(e).toMatchObject({
      shopId: SHOP,
      eventType: PAYMENT_PROOF_EVENT,
      idempotencyKey: `${PAYMENT_PROOF_EVENT}:${MSG}`,
      threadKey: `conv:${CONV}`,
      payload: { messageId: MSG, conversationId: CONV, mediaId: MEDIA },
    });
    expect(Object.keys(e.payload as object).sort()).toEqual([
      "conversationId",
      "mediaId",
      "messageId",
    ]);
  });
  it("order.cancelled cancels the payments of that order as the system, with the reason order_cancelled", async () => {
    const calls: string[] = [];
    const h = createOrderCancelledPaymentHandler({
      cancelForOrder: async (s, o, r, rq) => {
        calls.push(`${s} ${o} ${r} ${rq}`);
        return { cancelled: 1, needsRefund: 0 };
      },
    });
    await h(ctx("order.cancelled", { order_id: ORDER, status: "cancelled" }));
    expect(calls).toEqual([`${SHOP} ${ORDER} order_cancelled evt-1`]);
    await h(ctx("order.cancelled", { order_id: "x" }));
    await h(ctx("order.cancelled", {}));
    expect(calls).toHaveLength(1);
  });
  it("the proof event hands the picture of the conversation to the service; a bad id is ignored", async () => {
    const calls: string[] = [];
    const h = createPaymentProofHandler({
      recordProofForPicture: async (s, i, rq) => {
        calls.push(`${s} ${i.conversationId} ${i.mediaId} ${rq}`);
        return { recorded: true };
      },
    });
    await h(ctx(PAYMENT_PROOF_EVENT, { messageId: MSG, conversationId: CONV, mediaId: MEDIA }));
    expect(calls).toEqual([`${SHOP} ${CONV} ${MEDIA} evt-1`]);
    await h(ctx(PAYMENT_PROOF_EVENT, { conversationId: "x", mediaId: MEDIA }));
    await h(ctx(PAYMENT_PROOF_EVENT, { conversationId: CONV, mediaId: 5 }));
    expect(calls).toHaveLength(1);
  });
  it("a version conflict is tried again later; every other error passes through", async () => {
    const conflict = new HttpError(409, "version_conflict", "x");
    const a = createOrderCancelledPaymentHandler({
      cancelForOrder: async () => {
        throw conflict;
      },
    });
    await expect(a(ctx("order.cancelled", { order_id: ORDER }))).rejects.toBeInstanceOf(
      RetryLaterError,
    );
    const b = createPaymentProofHandler({
      recordProofForPicture: async () => {
        throw conflict;
      },
    });
    await expect(
      b(ctx(PAYMENT_PROOF_EVENT, { conversationId: CONV, mediaId: MEDIA })),
    ).rejects.toBeInstanceOf(RetryLaterError);
    const c = createPaymentProofHandler({
      recordProofForPicture: async () => {
        throw new HttpError(500, "boom", "x");
      },
    });
    await expect(
      c(ctx(PAYMENT_PROOF_EVENT, { conversationId: CONV, mediaId: MEDIA })),
    ).rejects.toBeInstanceOf(HttpError);
  });
});
