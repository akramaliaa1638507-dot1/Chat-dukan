import type { OutboxHandler, OutboxHandlerEntry } from "../../jobs/registry.js";
import { consumeUsage, UsageRefused } from "../billing/usage.js";
import { combineOutboxHandlers } from "../refunds/events.js";
import type { SmsEvent, SmsLanguage } from "./rules.js";
import { sendOrderSms, type SmsSender } from "./send.js";

type Row = { enabled: boolean; language: SmsLanguage; approved_at: unknown; consented: boolean; phone: string | null; shop_name: string; order_ref: string };

/** Which SMS an order or delivery event stands for (phase 216). */
export function smsEventOf(eventType: string, payload: Record<string, unknown>): SmsEvent | null {
  if (eventType === "order.accepted") return "accepted";
  if (eventType === "order.cancelled") return "cancelled";
  if (eventType === "delivery.delivered") return "delivered";
  return eventType === "delivery.status_changed" && payload["status"] === "in_transit" ? "out_for_delivery" : null;
}

export function createOrderSmsHandler(sender: SmsSender, opts: { billingEnforced?: boolean } = {}): OutboxHandler {
  return async (ctx) => {
    const event = smsEventOf(ctx.event.eventType, ctx.event.payload);
    const orderId = ctx.event.payload["order_id"];
    if (!event || typeof orderId !== "string") return;
    const row = await ctx.inTx(async (q) => (await q.query<Row>("select * from private.sms_order_context($1)", [orderId])).rows[0]);
    if (!row) return;
    await sendOrderSms(
      { settings: { enabled: row.enabled, language: row.language, approvedAt: row.approved_at }, consented: row.consented, phone: row.phone, shopName: row.shop_name, orderRef: row.order_ref, event },
      {
        claim: async (segments) => {
          try {
            return await ctx.inTx(async (q) => {
              const claimed = (await q.query(
                "insert into public.sms_messages (shop_id, order_id, event, segments) values ($1, $2, $3, $4) on conflict do nothing",
                [ctx.shopId, orderId, event, segments],
              )).rowCount === 1;
              // Phase 228: over the plan's limit the throw takes the claim back and nothing is sent.
              if (claimed && opts.billingEnforced) await consumeUsage(q, { shopId: ctx.shopId, meter: "sms", quantity: segments, key: `sms:${orderId}:${event}` });
              return claimed;
            });
          } catch (err) {
            if (!(err instanceof UsageRefused)) throw err;
            ctx.logger.info({ reason: err.reason }, "order sms not sent: plan limit");
            return false;
          }
        },
        finish: (status) => ctx.inTx(async (q) => {
          await q.query("update public.sms_messages set status = $4 where shop_id = $1 and order_id = $2 and event = $3", [ctx.shopId, orderId, event, status]);
        }),
      },
      sender,
    );
  };
}

const SMS_EVENT_TYPES: readonly string[] = ["order.accepted", "order.cancelled", "delivery.status_changed", "delivery.delivered"];

/** Adds the SMS after the existing listener of an event: the order, payment and refund work always runs first. */
export function withOrderSms(entries: readonly OutboxHandlerEntry[], sender: SmsSender | null, opts: { billingEnforced?: boolean } = {}): OutboxHandlerEntry[] {
  if (!sender) return [...entries];
  const sms = createOrderSmsHandler(sender, opts);
  return entries.map((e) => (SMS_EVENT_TYPES.includes(e.eventType) ? { ...e, handler: combineOutboxHandlers(e.handler, sms) } : e));
}
