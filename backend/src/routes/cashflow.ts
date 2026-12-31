import { Router } from "express";
import type { Request, RequestHandler } from "express";
import {
  accountSchema, cashflowSummarySchema, createAccountRequestSchema, createExpenseRequestSchema, expenseSchema, listAccountsResponseSchema,
  listExpensesResponseSchema, payExpenseRequestSchema, createInvoiceRequestSchema, invoiceSchema, listInvoicesResponseSchema, createApiKeyRequestSchema, importStatementRequestSchema, matchStatementRequestSchema, statementSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { CashflowApiService } from "../modules/cashflow/api-keys.js";
import type { CashflowService } from "../modules/cashflow/service.js";
import { HttpError } from "../problem.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parse<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } }, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new HttpError(422, "validation_error", "Validation failed", undefined, {}, r.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })));
  return r.data;
}

/**
 * Mounted at /v1/shops/:shopId/cashflow (phase 279). Reading needs `cashflow.read`, recording `cashflow.write`, cancelling
 * `cashflow.approve`; the database checks again, and the shop's plan must include CashFlow. No route moves money.
 */
export function cashflowRouter(identity: IdentityStore, cashflow: CashflowService, limits: { shop: RequestHandler }, apiKeys: CashflowApiService): Router {
  const router = Router({ mergeParams: true });
  const expenseId = (req: Request): string => {
    const id = req.params["expenseId"];
    if (typeof id !== "string" || !UUID.test(id)) throw new HttpError(404, "not_found", "Expense not found");
    return id;
  };

  router.get("/", requireShop(identity, "cashflow.read"), limits.shop, async (req, res) => {
    res.json(cashflowSummarySchema.parse({ balances: await cashflow.summary(getAuth(req).userId, getShop(req).id) }));
  });
  router.get("/accounts", requireShop(identity, "cashflow.read"), limits.shop, async (req, res) => {
    res.json(listAccountsResponseSchema.parse({ accounts: await cashflow.accounts(getAuth(req).userId, getShop(req).id) }));
  });
  router.post("/accounts", requireShop(identity, "cashflow.write"), limits.shop, async (req, res) => {
    const body = parse(createAccountRequestSchema, req.body);
    res.status(201).json(accountSchema.parse(await cashflow.createAccount(getAuth(req).userId, getShop(req).id, body)));
  });
  router.get("/expenses", requireShop(identity, "cashflow.read"), limits.shop, async (req, res) => {
    res.json(listExpensesResponseSchema.parse({ expenses: await cashflow.expenses(getAuth(req).userId, getShop(req).id) }));
  });
  router.post("/expenses", requireShop(identity, "cashflow.write"), limits.shop, async (req, res) => {
    const body = parse(createExpenseRequestSchema, req.body);
    res.status(201).json(expenseSchema.parse(await cashflow.createExpense(getAuth(req).userId, getShop(req).id, body)));
  });
  router.post("/expenses/:expenseId/pay", requireShop(identity, "cashflow.write"), limits.shop, async (req, res) => {
    const body = parse(payExpenseRequestSchema, req.body);
    res.json(expenseSchema.parse(await cashflow.payExpense(getAuth(req).userId, getShop(req).id, expenseId(req), body.account_id)));
  });
  router.post("/expenses/:expenseId/cancel", requireShop(identity, "cashflow.approve"), limits.shop, async (req, res) => {
    res.json(expenseSchema.parse(await cashflow.cancelExpense(getAuth(req).userId, getShop(req).id, expenseId(req))));
  });
  const invoiceId = (req: Request): string => {
    const id = req.params["invoiceId"];
    if (typeof id !== "string" || !UUID.test(id)) throw new HttpError(404, "not_found", "Invoice not found");
    return id;
  };
  router.get("/invoices", requireShop(identity, "cashflow.read"), limits.shop, async (req, res) => {
    res.json(listInvoicesResponseSchema.parse({ invoices: await cashflow.invoices(getAuth(req).userId, getShop(req).id) }));
  });
  router.post("/invoices", requireShop(identity, "cashflow.write"), limits.shop, async (req, res) => {
    const body = parse(createInvoiceRequestSchema, req.body);
    res.status(201).json(invoiceSchema.parse(await cashflow.createInvoice(getAuth(req).userId, getShop(req).id, body)));
  });
  router.post("/invoices/:invoiceId/pay", requireShop(identity, "cashflow.write"), limits.shop, async (req, res) => {
    const body = parse(payExpenseRequestSchema, req.body);
    res.json(invoiceSchema.parse(await cashflow.payInvoice(getAuth(req).userId, getShop(req).id, invoiceId(req), body.account_id)));
  });
  router.post("/invoices/:invoiceId/cancel", requireShop(identity, "cashflow.approve"), limits.shop, async (req, res) => {
    res.json(invoiceSchema.parse(await cashflow.cancelInvoice(getAuth(req).userId, getShop(req).id, invoiceId(req))));
  });
  const param = (req: Request, name: string): string => {
    const id = req.params[name];
    if (typeof id !== "string" || !UUID.test(id)) throw new HttpError(404, "not_found", "Not found");
    return id;
  };
  router.get("/accounts/:accountId/statement", requireShop(identity, "cashflow.read"), limits.shop, async (req, res) => {
    res.json(statementSchema.parse(await cashflow.statement(getAuth(req).userId, getShop(req).id, param(req, "accountId"))));
  });
  router.post("/accounts/:accountId/statement", requireShop(identity, "cashflow.write"), limits.shop, async (req, res) => {
    const body = parse(importStatementRequestSchema, req.body);
    res.json(statementSchema.parse(await cashflow.importStatement(getAuth(req).userId, getShop(req).id, param(req, "accountId"), body)));
  });
  router.post("/statement-lines/:lineId/match", requireShop(identity, "cashflow.write"), limits.shop, async (req, res) => {
    const body = parse(matchStatementRequestSchema, req.body);
    res.json(statementSchema.parse(await cashflow.matchLine(getAuth(req).userId, getShop(req).id, param(req, "lineId"), body.journal_id)));
  });
  router.get("/api-keys", requireShop(identity, "cashflow.approve"), limits.shop, async (req, res) => {
    res.json({ keys: await apiKeys.keys(getAuth(req).userId, getShop(req).id) });
  });
  router.post("/api-keys", requireShop(identity, "cashflow.approve"), limits.shop, async (req, res) => {
    const body = parse(createApiKeyRequestSchema, req.body);
    res.status(201).json(await apiKeys.createKey(getAuth(req).userId, getShop(req).id, body));
  });
  router.post("/api-keys/:keyId/revoke", requireShop(identity, "cashflow.approve"), limits.shop, async (req, res) => {
    await apiKeys.revokeKey(getAuth(req).userId, getShop(req).id, param(req, "keyId"));
    res.json({ revoked: true });
  });
  router.post("/start-only", requireShop(identity, "billing.manage"), limits.shop, async (req, res) => {
    await cashflow.startOnly(getAuth(req).userId, getShop(req).id);
    res.json({ started: true });
  });
  return router;
}
