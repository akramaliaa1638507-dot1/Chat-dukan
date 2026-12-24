import { Router } from "express";
import type { RequestHandler } from "express";
import {
  adminCostEntrySchema,
  adminCostListSchema,
  adminCostRequestSchema,
  adminCostsQuerySchema,
  adminCreatedSchema,
  adminMeSchema,
  adminReportDetailSchema,
  adminReportListSchema,
  adminReportsQuerySchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import type { PlatformAdminService } from "../modules/platform-admin/index.js";
import { HttpError } from "../problem.js";

/**
 * Mounted at /v1/admin/company-ai (phase 97). The admin API of the Company AI reports and the hand-entered costs (docs/05 section 9.7d). No shop.
 * The person is the verified caller only: no user id comes from the URL, the query or the body (strict schemas refuse one). WHO may do what is decided
 * by the database (an active admin with MFA; reports: finance, engineer, super_admin; costs: finance, super_admin), so every refusal is one 403.
 */
export function adminCompanyAiRouter(
  service: PlatformAdminService,
  limits: { settings: RequestHandler },
): Router {
  const router = Router();
  const invalid = (issues: { path: PropertyKey[]; message: string }[]): HttpError =>
    new HttpError(
      422,
      "validation_error",
      "Validation failed",
      undefined,
      {},
      issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
    );

  router.get("/me", limits.settings, async (req, res) => {
    res.json(adminMeSchema.parse(await service.whoami(getAuth(req).userId)));
  });

  router.get("/reports", limits.settings, async (req, res) => {
    const q = adminReportsQuerySchema.safeParse(req.query);
    if (!q.success) throw invalid(q.error.issues);
    const rows = await service.listReports(getAuth(req).userId, {
      kind: q.data.kind ?? null,
      ...(q.data.limit === undefined ? {} : { limit: q.data.limit }),
      before: q.data.before ?? null,
    });
    res.json(
      adminReportListSchema.parse({
        reports: rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          period_start: r.periodStart,
          period_end: r.periodEnd,
          has_narrative: r.hasNarrative,
          narrative_checked: r.narrativeChecked,
          delivered_at: r.deliveredAt,
          created_at: r.createdAt,
        })),
      }),
    );
  });

  router.get("/reports/:id", limits.settings, async (req, res) => {
    const r = await service.getReport(getAuth(req).userId, String(req.params["id"]));
    res.json(
      adminReportDetailSchema.parse({
        id: r.id,
        kind: r.kind,
        period_start: r.periodStart,
        period_end: r.periodEnd,
        has_narrative: r.hasNarrative,
        narrative_checked: r.narrativeChecked,
        delivered_at: r.deliveredAt,
        created_at: r.createdAt,
        tables: r.tables,
        narrative: r.narrative,
      }),
    );
  });

  router.get("/costs", limits.settings, async (req, res) => {
    const q = adminCostsQuerySchema.safeParse(req.query);
    if (!q.success) throw invalid(q.error.issues);
    const rows = await service.listCosts(getAuth(req).userId, {
      month: q.data.month ?? null,
      includeOld: q.data.include_old === "true",
    });
    res.json(
      adminCostListSchema.parse({
        costs: rows.map((c) =>
          adminCostEntrySchema.parse({
            id: c.id,
            month: c.month,
            category: c.category,
            vendor: c.vendor,
            amount_minor: c.amountMinor,
            currency: c.currency,
            note: c.note,
            entered_by: c.enteredBy,
            entered_at: c.enteredAt,
            superseded_by: c.supersededBy,
          }),
        ),
      }),
    );
  });

  const toInput = (b: {
    month: string;
    category: string;
    vendor: string;
    amount_minor: number;
    currency: string;
    note?: string | null | undefined;
  }) => ({
    month: b.month,
    category: b.category,
    vendor: b.vendor,
    amountMinor: b.amount_minor,
    currency: b.currency,
    note: b.note ?? null,
  });

  router.post("/costs", limits.settings, async (req, res) => {
    const b = adminCostRequestSchema.safeParse(req.body);
    if (!b.success) throw invalid(b.error.issues);
    res
      .status(201)
      .json(
        adminCreatedSchema.parse(await service.enterCost(getAuth(req).userId, toInput(b.data))),
      );
  });

  // A correction is a new entry that replaces the old one; the old one stays as the record of what was entered before.
  router.post("/costs/:id/correct", limits.settings, async (req, res) => {
    const b = adminCostRequestSchema.safeParse(req.body);
    if (!b.success) throw invalid(b.error.issues);
    res
      .status(201)
      .json(
        adminCreatedSchema.parse(
          await service.correctCost(getAuth(req).userId, String(req.params["id"]), toInput(b.data)),
        ),
      );
  });

  return router;
}
