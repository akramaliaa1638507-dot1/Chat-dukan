import { Router } from "express";
import type { Request, RequestHandler } from "express";
import {
  cancelCourierJobRequestSchema, courierCashRequestSchema, courierJobsResponseSchema, courierKeySchema, courierSettingsResponseSchema, deliveryExceptionsResponseSchema, deliveryPolicySchema,
  dispatchCourierRequestSchema, updateCourierSettingsRequestSchema, updateDeliveryPolicyRequestSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import type { Queryable, TxRunner } from "../db/pool.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { LogisticsService } from "../logistics/service.js";
import type { PolicyRow } from "../logistics/types.js";
import type { CourierApiService } from "../modules/courier-booking/api.js";
import { HttpError } from "../problem.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parse<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } }, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new HttpError(422, "validation_error", "Validation failed", undefined, {}, r.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })));
  return r.data;
}

export interface CourierPolicyDeps {
  logistics: Pick<LogisticsService, "getPolicy" | "updatePolicy">;
  currencyOf(userId: string, shopId: string): Promise<string>;
}

export const shopCurrencyReader = (tx: TxRunner) => (userId: string, shopId: string) =>
  tx.inShopTx(userId, shopId, async (q: Queryable) => {
    const { rows } = await q.query<{ default_currency: string }>("select default_currency from public.shops where id = $1", [shopId]);
    if (!rows[0]) throw new HttpError(404, "not_found", "Not found");
    return rows[0].default_currency;
  });

/**
 * Mounted at /v1/shops/:shopId/courier (phase 174). Jobs need `delivery.assign`; settings and policy need `integrations.manage`. The shop and the person come from the
 * verified membership. An action answers 202: the worker does it.
 */
export function courierRouter(identity: IdentityStore, courier: CourierApiService, policy: CourierPolicyDeps | null, limits: { shop: RequestHandler }): Router {
  const router = Router({ mergeParams: true });
  const me = (req: Request) => ({ userId: getAuth(req).userId, shopId: getShop(req).id });
  const jobId = (req: Request): string => {
    const id = req.params["jobId"];
    if (typeof id !== "string" || !UUID.test(id)) throw new HttpError(404, "courier_job_not_found", "Courier job not found");
    return id;
  };
  const policyDeps = (): CourierPolicyDeps => {
    if (!policy) throw new HttpError(503, "database_unavailable", "Database is not configured");
    return policy;
  };

  router.get("/exceptions", requireShop(identity, "delivery.assign"), limits.shop, async (req, res) => {
    const { userId, shopId } = me(req);
    const list = await courier.exceptions(userId, shopId);
    res.json(deliveryExceptionsResponseSchema.parse({ exceptions: list.map((x) => ({ id: x.id, delivery_id: x.deliveryId, order_id: x.orderId, order_number: x.orderNumber, kind: x.kind, detected_at: x.detectedAt })) }));
  });

  router.get("/jobs", requireShop(identity, "delivery.assign"), limits.shop, async (req, res) => {
    const { userId, shopId } = me(req);
    const jobs = await courier.list(userId, shopId);
    res.json(courierJobsResponseSchema.parse({
      jobs: jobs.map((j) => ({
        id: j.id, delivery_id: j.deliveryId, order_id: j.orderId, cod_amount_minor: j.codAmountMinor, currency: j.currency, cash_due: j.cashDue, courier_key: j.courierKey, status: j.status, hold_reason: j.holdReason, booking_ref: j.bookingRef,
        attempts_made: j.attemptsMade, booking_unknown: j.bookingUnknown, courier_delivered: j.courierDelivered, created_at: j.createdAt,
      })),
    }));
  });

  router.post("/jobs", requireShop(identity, "delivery.assign"), limits.shop, async (req, res) => {
    const b = parse(dispatchCourierRequestSchema, req.body);
    const { userId, shopId } = me(req);
    await courier.dispatch(userId, shopId, b.delivery_id, req.requestId);
    res.status(202).json({ accepted: true });
  });

  router.post("/jobs/:jobId/retry", requireShop(identity, "delivery.assign"), limits.shop, async (req, res) => {
    const { userId, shopId } = me(req);
    await courier.retry(userId, shopId, jobId(req), req.requestId);
    res.status(202).json({ accepted: true });
  });

  router.post("/jobs/:jobId/cancel", requireShop(identity, "delivery.assign"), limits.shop, async (req, res) => {
    const id = jobId(req);
    const b = parse(cancelCourierJobRequestSchema, req.body);
    const { userId, shopId } = me(req);
    await courier.cancel(userId, shopId, id, b.confirmed_with_courier, req.requestId);
    res.status(202).json({ accepted: true });
  });

  router.post("/jobs/:jobId/cash", requireShop(identity, "delivery.assign"), limits.shop, async (req, res) => {
    const id = jobId(req);
    const b = parse(courierCashRequestSchema, req.body);
    const { userId, shopId } = me(req);
    await courier.recordCash(userId, shopId, id, b.collected_minor, req.requestId);
    res.status(202).json({ accepted: true });
  });

  router.get("/settings", requireShop(identity, "integrations.manage"), limits.shop, async (req, res) => {
    const { userId, shopId } = me(req);
    const list = await courier.settings(userId, shopId);
    res.json(courierSettingsResponseSchema.parse({ couriers: list.map((c) => ({ courier_key: c.courierKey, name: c.name, available: c.available, enabled: c.enabled, priority: c.priority, connection_status: c.connectionStatus, pickup: c.pickup })) }));
  });

  router.put("/settings/:courierKey", requireShop(identity, "integrations.manage"), limits.shop, async (req, res) => {
    const key = parse(courierKeySchema, req.params["courierKey"]);
    const b = parse(updateCourierSettingsRequestSchema, req.body);
    const { userId, shopId } = me(req);
    await courier.saveSettings(userId, shopId, key, b, req.requestId);
    res.json({ saved: true });
  });

  router.get("/policy", requireShop(identity, "integrations.manage"), limits.shop, async (req, res) => {
    const { userId, shopId } = me(req);
    const p = policyDeps();
    res.json(deliveryPolicySchema.parse(await p.logistics.getPolicy(userId, { id: shopId, currency: await p.currencyOf(userId, shopId) })));
  });

  router.put("/policy", requireShop(identity, "integrations.manage"), limits.shop, async (req, res) => {
    const patch = parse(updateDeliveryPolicyRequestSchema, req.body) as Partial<PolicyRow>;
    const { userId, shopId } = me(req);
    const p = policyDeps();
    res.json(deliveryPolicySchema.parse(await p.logistics.updatePolicy(userId, { id: shopId, currency: await p.currencyOf(userId, shopId) }, patch, req.requestId)));
  });

  return router;
}
