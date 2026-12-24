import { Router } from "express";
import type { Request, RequestHandler } from "express";
import {
  budgetListSchema,
  killSwitchListSchema,
  setBudgetRequestSchema,
  setKillSwitchRequestSchema,
  usageQuerySchema,
  usageSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { LimitsService } from "../modules/ai/limits/service.js";
import { HttpError } from "../problem.js";

/**
 * Mounted at /v1/shops/:shopId/ai/limits (phase 33-1). Budgets, the kill switches and the AI usage of THIS shop. Every route needs
 * ai.manage. The person is the verified caller: no user id, shop id or switch scope is read from the URL or the body. Only the shop's
 * own switch can be set here; platform and environment switches are not on this API.
 */
export function aiLimitsRouter(
  identity: IdentityStore,
  service: LimitsService,
  limits: { shop: RequestHandler; settings: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });
  const shopOf = (req: Request): { id: string } => ({ id: getShop(req).id });
  const invalid = (issues: { path: PropertyKey[]; message: string }[]): HttpError =>
    new HttpError(
      422,
      "validation_error",
      "Validation failed",
      undefined,
      {},
      issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
    );

  router.get(
    "/usage",
    requireShop(identity, "ai.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      const parsed = usageQuerySchema.safeParse(req.query);
      if (!parsed.success) throw invalid(parsed.error.issues);
      res.json(
        usageSchema.parse(await service.usage(getAuth(req).userId, shopOf(req), parsed.data.days)),
      );
    },
  );

  router.get(
    "/budgets",
    requireShop(identity, "ai.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      res.json(budgetListSchema.parse(await service.listBudgets(getAuth(req).userId, shopOf(req))));
    },
  );

  router.put(
    "/budgets",
    requireShop(identity, "ai.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      const parsed = setBudgetRequestSchema.safeParse(req.body);
      if (!parsed.success) throw invalid(parsed.error.issues);
      res.json(
        budgetListSchema.parse(
          await service.setBudget(getAuth(req).userId, shopOf(req), parsed.data, req.requestId),
        ),
      );
    },
  );

  router.get(
    "/kill-switches",
    requireShop(identity, "ai.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      res.json(
        killSwitchListSchema.parse(await service.listSwitches(getAuth(req).userId, shopOf(req))),
      );
    },
  );

  router.put(
    "/kill-switches",
    requireShop(identity, "ai.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      const parsed = setKillSwitchRequestSchema.safeParse(req.body);
      if (!parsed.success) throw invalid(parsed.error.issues);
      res.json(
        killSwitchListSchema.parse(
          await service.setSwitch(getAuth(req).userId, shopOf(req), parsed.data, req.requestId),
        ),
      );
    },
  );

  return router;
}
