import { Router } from "express";
import type { Request, RequestHandler } from "express";
import { createApiExpenseRequestSchema } from "@chatdukan/shared";
import type { CashflowApiService } from "../modules/cashflow/api-keys.js";
import { HttpError } from "../problem.js";

/**
 * Mounted at /v1/public/cashflow (phase 282), BEFORE the signed-in router: the only credential is the API key
 * ("Authorization: Bearer cfk_..."). The shop comes from the key, never from the URL or the body. No route moves money.
 */
export function publicCashflowRouter(api: CashflowApiService, limits: { publicCatalog: RequestHandler }): Router {
  const router = Router();
  const secret = (req: Request): string => {
    const match = /^Bearer (cfk_[A-Za-z0-9_-]{43})$/.exec(req.header("authorization") ?? "");
    if (!match) throw new HttpError(401, "unauthorized", "An API key is needed");
    return match[1] as string;
  };

  router.get("/balances", limits.publicCatalog, async (req, res) => {
    res.json({ balances: await api.balances(secret(req)) });
  });
  router.get("/transactions", limits.publicCatalog, async (req, res) => {
    const before = req.query["before"];
    if (before !== undefined && (typeof before !== "string" || Number.isNaN(Date.parse(before)))) throw new HttpError(422, "validation_error", "Invalid before");
    res.json({ transactions: await api.transactions(secret(req), before ?? null) });
  });
  router.post("/expenses", limits.publicCatalog, async (req, res) => {
    const key = secret(req);
    const idempotency = req.header("idempotency-key") ?? "";
    if (!/^[A-Za-z0-9._-]{8,90}$/.test(idempotency)) throw new HttpError(422, "validation_error", "Idempotency-Key header is needed");
    const body = createApiExpenseRequestSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(422, "validation_error", "Validation failed");
    res.status(201).json(await api.addExpense(key, idempotency, body.data));
  });
  return router;
}
