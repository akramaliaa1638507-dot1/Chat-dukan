import { Router } from "express";
import type { RequestHandler } from "express";
import { onboardingStateSchema, onboardingStepSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { OnboardingService, OnboardingShop } from "../modules/onboarding/service.js";
import { HttpError } from "../problem.js";

/**
 * Mounted at /v1/shops/:shopId/onboarding. Needs settings.write. The wizard facts (country, language, currency, status)
 * come from the verified membership, so an answer is always checked against the shop's own country.
 */
export function onboardingRouter(
  identity: IdentityStore,
  onboarding: OnboardingService,
  limits: { shop: RequestHandler; onboarding: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });

  const shopOf = (req: Parameters<typeof getShop>[0]): OnboardingShop => {
    const s = getShop(req);
    return {
      id: s.id,
      status: s.status,
      country: s.business_country,
      language: s.default_language,
      currency: s.default_currency,
    };
  };

  router.get(
    "/",
    requireShop(identity, "settings.write"),
    limits.shop,
    limits.onboarding,
    async (req, res) => {
      res.json(
        onboardingStateSchema.parse(await onboarding.getState(getAuth(req).userId, shopOf(req))),
      );
    },
  );

  router.put(
    "/steps/:step",
    requireShop(identity, "settings.write"),
    limits.shop,
    limits.onboarding,
    async (req, res) => {
      const step = onboardingStepSchema.safeParse(req.params["step"]);
      if (!step.success) throw new HttpError(404, "not_found", "Not found");
      res.json(
        onboardingStateSchema.parse(
          await onboarding.saveStep(getAuth(req).userId, shopOf(req), step.data, req.body),
        ),
      );
    },
  );

  router.post(
    "/complete",
    requireShop(identity, "settings.write"),
    limits.shop,
    limits.onboarding,
    async (req, res) => {
      res.json(
        onboardingStateSchema.parse(
          await onboarding.complete(getAuth(req).userId, shopOf(req), req.requestId),
        ),
      );
    },
  );

  return router;
}
