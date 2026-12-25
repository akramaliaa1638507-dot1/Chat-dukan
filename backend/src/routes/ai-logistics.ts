import { Router } from "express";
import type { Request, RequestHandler } from "express";
import { z } from "zod";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { LogisticsAdviceService } from "../modules/ai/runtime/logistics-api.js";
import { HttpError } from "../problem.js";

const uuid = z.string().uuid();
const agentBody = z.object({ enabled: z.boolean() }).strict();
const askBody = z.object({ request_key: uuid }).strict();

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new HttpError(422, "validation_error", "Validation failed");
  return r.data;
}

/** Mounted at /v1/shops/:shopId/ai/logistics (phase 180c). The shop and the person come from the verified membership. */
export function aiLogisticsRouter(identity: IdentityStore, service: LogisticsAdviceService, limits: { shop: RequestHandler }): Router {
  const router = Router({ mergeParams: true });
  const me = (req: Request) => ({ userId: getAuth(req).userId, shopId: getShop(req).id });

  router.get("/agent", requireShop(identity, "ai.manage"), limits.shop, async (req, res) => {
    const { userId, shopId } = me(req);
    res.json({ enabled: await service.enabled(userId, shopId) });
  });

  router.put("/agent", requireShop(identity, "ai.manage"), limits.shop, async (req, res) => {
    const { enabled } = parse(agentBody, req.body);
    const { userId, shopId } = me(req);
    await service.setEnabled(userId, shopId, enabled);
    res.json({ enabled });
  });

  router.post("/exceptions/:exceptionId/advice", requireShop(identity, "delivery.assign"), limits.shop, async (req, res) => {
    const exceptionId = parse(uuid, req.params["exceptionId"]);
    const { request_key } = parse(askBody, req.body);
    const { userId, shopId } = me(req);
    const status = await service.ask(userId, shopId, exceptionId, request_key);
    res.status(status === "asked" ? 202 : 200).json({ status });
  });

  router.get("/exceptions/:exceptionId/advice", requireShop(identity, "delivery.assign"), limits.shop, async (req, res) => {
    const exceptionId = parse(uuid, req.params["exceptionId"]);
    const { userId, shopId } = me(req);
    const key = req.query["request_key"] === undefined ? null : parse(uuid, req.query["request_key"]);
    // The run is read first: a run that ends between the two reads has its advice already stored.
    const run_ended = key === null ? false : await service.runEnded(userId, shopId, key);
    res.json({ advice: await service.advice(userId, shopId, exceptionId), run_ended });
  });

  return router;
}
