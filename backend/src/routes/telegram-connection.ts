import { Router } from "express";
import type { Request, RequestHandler } from "express";
import { connectTelegramRequestSchema, telegramConnectionStateSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import type { ChannelGate } from "../modules/feature-flags/channel-gate.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { TelegramConnectionService } from "../modules/telegram/connection.js";
import { HttpError } from "../problem.js";

/**
 * Mounted at /v1/shops/:shopId/telegram (phase 167). Every route needs integrations.manage. The shop comes from the verified membership; a shop id in the body is
 * refused by the strict schema. No answer contains the bot token or a secret (the service never has them to give), and the connect answer is never cached.
 */
export function telegramConnectionRouter(identity: IdentityStore, service: TelegramConnectionService, limits: { shop: RequestHandler; settings: RequestHandler }, gate?: ChannelGate): Router {
  const router = Router({ mergeParams: true });
  const shopOf = (req: Request): { id: string } => ({ id: getShop(req).id });
  const guard = [requireShop(identity, "integrations.manage"), limits.shop, limits.settings] as const;

  router.get("/", ...guard, async (req, res) => {
    res.json(telegramConnectionStateSchema.parse(await service.state(getAuth(req).userId, shopOf(req))));
  });

  router.post("/connect", ...guard, async (req, res) => {
    const parsed = connectTelegramRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(422, "validation_error", "Validation failed", undefined, {}, parsed.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })));
    }
    if (gate && !(await gate.isOn(shopOf(req).id, "telegram"))) throw new HttpError(409, "channel_off", "Telegram is switched off for now");
    res.setHeader("Cache-Control", "no-store");
    res.json(telegramConnectionStateSchema.parse(await service.connect(getAuth(req).userId, shopOf(req), parsed.data, req.requestId)));
  });

  router.post("/disconnect", ...guard, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(telegramConnectionStateSchema.parse(await service.disconnect(getAuth(req).userId, shopOf(req), req.requestId)));
  });

  return router;
}
