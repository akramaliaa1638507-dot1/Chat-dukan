import { writeAudit } from "../../audit/audit-log.js";
import type { CourierCredentials } from "../../couriers/adapter.js";
import type { OutboxHandler, OutboxHandlerEntry } from "../../jobs/registry.js";
import { HttpError } from "../../problem.js";
import { COURIER_BOOK_EVENT, COURIER_CANCEL_EVENT, COURIER_CASH_EVENT, COURIER_RETRY_EVENT } from "./events.js";
import { parseCredentials } from "./handlers.js";
import type { CourierWorkerDeps } from "./handlers.js";

/** The worker side of a merchant's actions (phase 174). Each reads the job again: the state may have changed since the request. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const retry = { maxAttempts: 8, baseSeconds: 30, capSeconds: 600 };

export function courierActionHandlers(deps: CourierWorkerDeps): OutboxHandlerEntry[] {
  const { repo, reads, couriers } = deps;
  const jobId = (ctx: Parameters<OutboxHandler>[0]): string | null => {
    const v = ctx.event.payload["job_id"];
    return typeof v === "string" && UUID.test(v) ? v : null;
  };

  const tryAgain: OutboxHandler = async (ctx) => {
    const id = jobId(ctx);
    if (!id) return;
    await ctx.inTx(async (q) => {
      const job = await repo.lockJob(q, ctx.shopId, id);
      if (job?.status !== "held" || (await repo.openAttempt(q, ctx.shopId, id))) return;
      const facts = await reads.job(q, ctx.shopId, id);
      if (!facts) return;
      await repo.setJob(q, ctx.shopId, id, "queued");
      await ctx.outbox.enqueue(q, {
        shopId: ctx.shopId, eventType: COURIER_BOOK_EVENT, idempotencyKey: `${COURIER_BOOK_EVENT}:${id}:retry:${ctx.event.id}`,
        aggregateType: "delivery", aggregateId: facts.deliveryId, payload: { job_id: id },
      });
    });
  };

  const cancel: OutboxHandler = async (ctx) => {
    const id = jobId(ctx);
    if (!id) return;
    const facts = await ctx.inTx((q) => reads.job(q, ctx.shopId, id));
    if (!facts) return;
    const end = () =>
      ctx.inTx(async (q) => {
        const job = await repo.lockJob(q, ctx.shopId, id);
        if (job?.status === facts.status) await repo.setJob(q, ctx.shopId, id, "cancelled");
      });
    if (facts.status === "queued" || facts.status === "held") return end();
    // Once the goods have left, a booking is no longer cancelled from here.
    if (facts.status !== "booked" || (facts.deliveryStatus !== "requested" && facts.deliveryStatus !== "assigned" && facts.deliveryStatus !== "cancelled")) return;

    const found = await ctx.inTx(async (q) => {
      const shipment = await reads.shipment(q, ctx.shopId, facts.deliveryId, facts.courierKey);
      const ref = await reads.bookingRef(q, ctx.shopId, id);
      return { accountId: shipment?.integrationAccountId ?? null, ref };
    });
    const adapter = couriers.get(facts.courierKey);
    let credentials: CourierCredentials | null = {};
    if (found.accountId !== null) credentials = deps.credentials ? parseCredentials(await deps.credentials(ctx.shopId, found.accountId)) : null;
    if (!adapter?.cancelShipment || !adapter.capabilities.has("cancel") || !credentials || !found.ref) {
      await ctx.inTx((q) => writeAudit(q, { shopId: ctx.shopId, actor: { type: "system" }, action: "courier.cancel_manual", entityType: "delivery", entityId: facts.deliveryId, before: null, after: { job_id: id } }));
      return;
    }
    // Outside any transaction. A failure throws, and the outbox tries again.
    const res = await adapter.cancelShipment(found.ref, credentials);
    if (res.status !== "cancelled") throw new Error("the courier did not cancel the booking");
    await end();
  };

  const cash: OutboxHandler = async (ctx) => {
    const id = jobId(ctx);
    const amount = ctx.event.payload["collected_minor"];
    if (!id || typeof amount !== "number") return;
    const facts = await ctx.inTx((q) => reads.job(q, ctx.shopId, id));
    if (facts?.status !== "booked") return;
    try {
      await deps.deliveries.courierReport(ctx.shopId, facts.deliveryId, { to: "delivered", collectedMinor: amount });
    } catch (err) {
      if (!(err instanceof HttpError && err.status === 422)) throw err;
      await ctx.inTx((q) => writeAudit(q, { shopId: ctx.shopId, actor: { type: "system" }, action: "courier.report_refused", entityType: "delivery", entityId: facts.deliveryId, before: null, after: { job_id: id } }));
    }
  };

  return [
    { eventType: COURIER_RETRY_EVENT, retry, handler: tryAgain },
    { eventType: COURIER_CANCEL_EVENT, retry, handler: cancel },
    { eventType: COURIER_CASH_EVENT, retry, handler: cash },
  ];
}
