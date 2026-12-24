import { Router } from "express";
import type { Request, RequestHandler } from "express";
import {
  createPromptRequestSchema,
  promptListSchema,
  promptVersionDetailSchema,
  promptVersionSummarySchema,
  retirePromptRequestSchema,
  updatePromptRequestSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { PromptsService } from "../modules/ai/prompts/service.js";
import { HttpError } from "../problem.js";

/**
 * Mounted at /v1/shops/:shopId/ai/prompts (phase 25C). Prompts of THIS shop only. Reading, drafting, sending to evaluation and taking a
 * prompt back to draft need ai.manage; approving, activating (also a rollback) and retiring need ai.approve. The person is the verified
 * caller: no user id, shop id, state or approver is read from the URL or the body. The rules (states, the evaluation gate) are in the database.
 */
export function aiPromptsRouter(
  identity: IdentityStore,
  service: PromptsService,
  limits: { shop: RequestHandler; settings: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });
  const shopOf = (req: Request): { id: string } => ({ id: getShop(req).id });
  const idOf = (req: Request): string => {
    const id = req.params["id"];
    if (
      typeof id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    )
      throw new HttpError(404, "prompt_not_found", "Prompt not found");
    return id;
  };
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
    "/",
    requireShop(identity, "ai.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      res.json(promptListSchema.parse(await service.list(getAuth(req).userId, shopOf(req))));
    },
  );

  router.get(
    "/:id",
    requireShop(identity, "ai.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      res.json(
        promptVersionDetailSchema.parse(
          await service.get(getAuth(req).userId, shopOf(req), idOf(req)),
        ),
      );
    },
  );

  router.post(
    "/",
    requireShop(identity, "ai.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      const parsed = createPromptRequestSchema.safeParse(req.body);
      if (!parsed.success) throw invalid(parsed.error.issues);
      res
        .status(201)
        .json(
          promptVersionSummarySchema.parse(
            await service.create(getAuth(req).userId, shopOf(req), parsed.data, req.requestId),
          ),
        );
    },
  );

  router.put(
    "/:id",
    requireShop(identity, "ai.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      const parsed = updatePromptRequestSchema.safeParse(req.body);
      if (!parsed.success) throw invalid(parsed.error.issues);
      res.json(
        promptVersionSummarySchema.parse(
          await service.update(
            getAuth(req).userId,
            shopOf(req),
            idOf(req),
            parsed.data,
            req.requestId,
          ),
        ),
      );
    },
  );

  router.post(
    "/:id/submit",
    requireShop(identity, "ai.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      res.json(
        promptVersionSummarySchema.parse(
          await service.submit(getAuth(req).userId, shopOf(req), idOf(req), req.requestId),
        ),
      );
    },
  );

  router.post(
    "/:id/revise",
    requireShop(identity, "ai.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      res.json(
        promptVersionSummarySchema.parse(
          await service.revise(getAuth(req).userId, shopOf(req), idOf(req), req.requestId),
        ),
      );
    },
  );

  router.post(
    "/:id/approve",
    requireShop(identity, "ai.approve"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      res.json(
        promptVersionSummarySchema.parse(
          await service.approve(getAuth(req).userId, shopOf(req), idOf(req), req.requestId),
        ),
      );
    },
  );

  router.post(
    "/:id/activate",
    requireShop(identity, "ai.approve"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      res.json(
        promptVersionSummarySchema.parse(
          await service.activate(getAuth(req).userId, shopOf(req), idOf(req), req.requestId),
        ),
      );
    },
  );

  router.post(
    "/:id/retire",
    requireShop(identity, "ai.approve"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      const parsed = retirePromptRequestSchema.safeParse(req.body);
      if (!parsed.success) throw invalid(parsed.error.issues);
      res.json(
        promptVersionSummarySchema.parse(
          await service.retire(
            getAuth(req).userId,
            shopOf(req),
            idOf(req),
            parsed.data,
            req.requestId,
          ),
        ),
      );
    },
  );

  return router;
}
