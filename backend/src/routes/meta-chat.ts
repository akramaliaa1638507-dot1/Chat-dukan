import { Router } from "express";
import type { RequestHandler } from "express";
import { connectMetaRequestSchema, disconnectMetaRequestSchema, metaConnectionStateSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import type { ChannelGate } from "../modules/feature-flags/channel-gate.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { MetaConnectionService } from "../modules/meta-chat/connection.js";
import { HttpError } from "../problem.js";

/** Mounted at /v1/shops/:shopId/meta-chat (phase 223). Every route needs integrations.manage. */
export function metaChatRouter(identity: IdentityStore, service: MetaConnectionService, limits: { shop: RequestHandler; settings: RequestHandler }, gate?: ChannelGate): Router {
  const router = Router({ mergeParams: true });
  const guard = [requireShop(identity, "integrations.manage"), limits.shop, limits.settings] as const;
  const bad = () => new HttpError(422, "validation_error", "Validation failed");

  router.get("/", ...guard, async (req, res) => {
    res.json(metaConnectionStateSchema.parse(await service.state(getAuth(req).userId, getShop(req).id)));
  });
  router.post("/connect", ...guard, async (req, res) => {
    const parsed = connectMetaRequestSchema.safeParse(req.body);
    if (!parsed.success) throw bad();
    if (gate && !(await gate.isOn(getShop(req).id, parsed.data.channel))) throw new HttpError(409, "channel_off", "This channel is switched off for now");
    res.json(metaConnectionStateSchema.parse(await service.connect(getAuth(req).userId, getShop(req).id, parsed.data, req.requestId)));
  });
  router.post("/disconnect", ...guard, async (req, res) => {
    const parsed = disconnectMetaRequestSchema.safeParse(req.body);
    if (!parsed.success) throw bad();
    res.json(metaConnectionStateSchema.parse(await service.disconnect(getAuth(req).userId, getShop(req).id, parsed.data, req.requestId)));
  });
  return router;
}
