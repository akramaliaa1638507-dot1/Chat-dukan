import { Router } from "express";
import type { RequestHandler } from "express";
import {
  deleteCustomerRequestSchema,
  exportRequestSchema,
  recordConsentRequestSchema,
  updatePrivacySettingsRequestSchema,
  privacySettingsResponseSchema,
  consentEntrySchema,
  consentPageSchema,
  dataRequestPageSchema,
  dataRequestSchema,
  deleteResponseSchema,
  exportResponseSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { PrivacyService } from "../modules/privacy/service.js";
import { HttpError } from "../problem.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validation(issues: { path: (string | number | symbol)[]; message: string }[]): HttpError {
  return new HttpError(
    422,
    "validation_error",
    "Validation failed",
    undefined,
    {},
    issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
  );
}
const bad = (field: string): HttpError => validation([{ path: [field], message: "invalid value" }]);

function pageParams(
  req: { query: Record<string, unknown> },
  cursor: "id" | "time",
): { limit: number; before: string | null } {
  let limit = 20;
  const l = req.query["limit"];
  if (l !== undefined) {
    if (typeof l !== "string" || !/^[0-9]{1,3}$/.test(l) || Number(l) < 1 || Number(l) > 100)
      throw bad("limit");
    limit = Number(l);
  }
  let before: string | null = null;
  const b = req.query["before"];
  if (b !== undefined) {
    if (typeof b !== "string") throw bad("before");
    if (cursor === "id" ? !/^[0-9]{1,19}$/.test(b) : Number.isNaN(Date.parse(b)) || b.length > 40)
      throw bad("before");
    before = b;
  }
  return { limit, before };
}

/**
 * Mounted at /v1/shops/:shopId/privacy. Every route needs privacy.manage (checked on the server) and runs the shop and
 * privacy limits only AFTER the membership check. The service runs everything in one shop transaction and audits changes.
 */
export function privacyRouter(
  identity: IdentityStore,
  privacy: PrivacyService,
  limits: { shop: RequestHandler; privacy: RequestHandler; privacyRequest: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/settings",
    requireShop(identity, "privacy.manage"),
    limits.shop,
    limits.privacy,
    async (req, res) => {
      res.json(
        privacySettingsResponseSchema.parse(
          await privacy.getSettings(getAuth(req).userId, getShop(req).id),
        ),
      );
    },
  );

  router.put(
    "/settings",
    requireShop(identity, "privacy.manage"),
    limits.shop,
    limits.privacy,
    async (req, res) => {
      const parsed = updatePrivacySettingsRequestSchema.safeParse(req.body);
      if (!parsed.success) throw validation(parsed.error.issues);
      res.json(
        privacySettingsResponseSchema.parse(
          await privacy.updateSettings(
            getAuth(req).userId,
            getShop(req).id,
            parsed.data,
            req.requestId,
          ),
        ),
      );
    },
  );

  router.get(
    "/consents",
    requireShop(identity, "privacy.manage"),
    limits.shop,
    limits.privacy,
    async (req, res) => {
      const { limit, before } = pageParams(req, "id");
      const c = req.query["customer_id"];
      if (c !== undefined && (typeof c !== "string" || !UUID.test(c))) throw bad("customer_id");
      const page = await privacy.listConsents(getAuth(req).userId, getShop(req).id, {
        customerId: (c as string | undefined) ?? null,
        limit,
        before,
      });
      res.json(consentPageSchema.parse(page));
    },
  );

  router.post(
    "/consents",
    requireShop(identity, "privacy.manage"),
    limits.shop,
    limits.privacy,
    async (req, res) => {
      const parsed = recordConsentRequestSchema.safeParse(req.body);
      if (!parsed.success) throw validation(parsed.error.issues);
      const entry = await privacy.recordConsent(
        getAuth(req).userId,
        getShop(req).id,
        parsed.data,
        req.requestId,
      );
      res.status(201).json(consentEntrySchema.parse(entry));
    },
  );

  router.get(
    "/requests",
    requireShop(identity, "privacy.manage"),
    limits.shop,
    limits.privacy,
    async (req, res) => {
      const { limit, before } = pageParams(req, "time");
      res.json(
        dataRequestPageSchema.parse(
          await privacy.listRequests(getAuth(req).userId, getShop(req).id, { limit, before }),
        ),
      );
    },
  );

  router.get(
    "/requests/:requestId",
    requireShop(identity, "privacy.manage"),
    limits.shop,
    limits.privacy,
    async (req, res) => {
      const id = req.params["requestId"];
      if (typeof id !== "string" || !UUID.test(id))
        throw new HttpError(404, "not_found", "Not found");
      const found = await privacy.getRequest(getAuth(req).userId, getShop(req).id, id);
      if (!found) throw new HttpError(404, "not_found", "Not found");
      res.json(dataRequestSchema.parse(found));
    },
  );

  // Export and deletion are the heavy, irreversible actions: their own, tighter limit.
  router.post(
    "/export",
    requireShop(identity, "privacy.manage"),
    limits.shop,
    limits.privacyRequest,
    async (req, res) => {
      const parsed = exportRequestSchema.safeParse(req.body);
      if (!parsed.success) throw validation(parsed.error.issues);
      const out = await privacy.exportCustomer(
        getAuth(req).userId,
        getShop(req).id,
        parsed.data.customer_id,
        req.requestId,
      );
      res.setHeader("Content-Disposition", 'attachment; filename="customer-export.json"');
      res.status(201).json(exportResponseSchema.parse(out));
    },
  );

  router.post(
    "/delete-customer",
    requireShop(identity, "privacy.manage"),
    limits.shop,
    limits.privacyRequest,
    async (req, res) => {
      const parsed = deleteCustomerRequestSchema.safeParse(req.body);
      if (!parsed.success) throw validation(parsed.error.issues);
      const out = await privacy.deleteCustomer(
        getAuth(req).userId,
        getShop(req).id,
        parsed.data.customer_id,
        req.requestId,
      );
      res.status(201).json(deleteResponseSchema.parse(out));
    },
  );

  return router;
}
