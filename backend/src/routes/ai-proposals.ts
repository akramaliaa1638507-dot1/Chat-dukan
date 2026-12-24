import { Router } from "express";
import type { Request, RequestHandler, Response } from "express";
import {
  decideProposalRequestSchema,
  proposalItemSchema,
  proposalListQuerySchema,
  proposalListSchema,
} from "@chatdukan/shared";
import type { ProposalDecision } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { ProposalsService } from "../modules/ai/proposals/api-service.js";
import { HttpError } from "../problem.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parse<T>(
  schema: {
    safeParse(
      v: unknown,
    ):
      | { success: true; data: T }
      | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
  },
  value: unknown,
): T {
  const r = schema.safeParse(value);
  if (!r.success)
    throw new HttpError(
      422,
      "validation_error",
      "Validation failed",
      undefined,
      {},
      r.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
    );
  return r.data;
}

/**
 * Mounted at /v1/shops/:shopId/ai/proposals (phase 33C-3a). The actions the AI asked to take and a person has to approve. Reading needs `ai.use`;
 * approving, rejecting and cancelling need `ai.approve` (to approve, the service also needs the permission of the tool itself). The shop and the
 * person come from the verified membership, never from the URL or the body, a proposal of another shop is a plain 404, and a decision has no body.
 * The AI has no route here: only a person decides.
 */
export function aiProposalsRouter(
  identity: IdentityStore,
  proposals: ProposalsService,
  limits: { shop: RequestHandler; aiAssistant: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });
  const proposalId = (req: Request): string => {
    const id = req.params["proposalId"];
    if (typeof id !== "string" || !UUID.test(id))
      throw new HttpError(404, "proposal_not_found", "Proposal not found");
    return id;
  };

  router.get(
    "/",
    requireShop(identity, "ai.use"),
    limits.shop,
    limits.aiAssistant,
    async (req, res) => {
      const query = parse(proposalListQuerySchema, req.query);
      res.json(
        proposalListSchema.parse(
          await proposals.list(getAuth(req).userId, { id: getShop(req).id }, query.status),
        ),
      );
    },
  );

  router.get(
    "/:proposalId",
    requireShop(identity, "ai.use"),
    limits.shop,
    limits.aiAssistant,
    async (req, res) => {
      const id = proposalId(req);
      res.json(
        proposalItemSchema.parse(
          await proposals.get(getAuth(req).userId, { id: getShop(req).id }, id),
        ),
      );
    },
  );

  // The three routes are written out in full, each with its own handler (the isolation registry reads this file line by line).
  const decide = async (req: Request, res: Response, decision: ProposalDecision): Promise<void> => {
    const id = proposalId(req);
    parse(decideProposalRequestSchema, req.body ?? {});
    const shop = getShop(req);
    res.json(
      proposalItemSchema.parse(
        await proposals.decide(
          getAuth(req).userId,
          { id: shop.id, permissions: shop.permissions },
          id,
          decision,
          req.requestId,
        ),
      ),
    );
  };
  router.post(
    "/:proposalId/approve",
    requireShop(identity, "ai.approve"),
    limits.shop,
    limits.aiAssistant,
    async (req, res) => decide(req, res, "approve"),
  );
  router.post(
    "/:proposalId/reject",
    requireShop(identity, "ai.approve"),
    limits.shop,
    limits.aiAssistant,
    async (req, res) => decide(req, res, "reject"),
  );
  router.post(
    "/:proposalId/cancel",
    requireShop(identity, "ai.approve"),
    limits.shop,
    limits.aiAssistant,
    async (req, res) => decide(req, res, "cancel"),
  );

  return router;
}
