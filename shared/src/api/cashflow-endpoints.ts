import { accountSchema, cashflowSummarySchema, expenseSchema, listAccountsResponseSchema, listExpensesResponseSchema, invoiceSchema, listInvoicesResponseSchema, statementSchema, listApiKeysResponseSchema, createApiKeyResponseSchema, revokeApiKeyResponseSchema, startCashflowOnlyResponseSchema } from "../cashflow/api.js";
import type { CreateAccountRequest, CreateExpenseRequest, CreateInvoiceRequest, ImportStatementRequest, CreateApiKeyRequest } from "../cashflow/api.js";
import type { ApiClient } from "./client.js";

const base = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/cashflow`;
const expensePath = (shopId: string, id: string) => `${base(shopId)}/expenses/${encodeURIComponent(id)}`;

export const getCashflowSummary = (c: ApiClient, shopId: string) => c.get(base(shopId), cashflowSummarySchema);
export const listCashflowAccounts = (c: ApiClient, shopId: string) => c.get(`${base(shopId)}/accounts`, listAccountsResponseSchema);
export const createCashflowAccount = (c: ApiClient, shopId: string, body: CreateAccountRequest) => c.post(`${base(shopId)}/accounts`, body, accountSchema);
export const listCashflowExpenses = (c: ApiClient, shopId: string) => c.get(`${base(shopId)}/expenses`, listExpensesResponseSchema);
export const createCashflowExpense = (c: ApiClient, shopId: string, body: CreateExpenseRequest) => c.post(`${base(shopId)}/expenses`, body, expenseSchema);
export const payCashflowExpense = (c: ApiClient, shopId: string, id: string, body: { account_id: string }) => c.post(`${expensePath(shopId, id)}/pay`, body, expenseSchema);
export const cancelCashflowExpense = (c: ApiClient, shopId: string, id: string) => c.post(`${expensePath(shopId, id)}/cancel`, {}, expenseSchema);

const invoicePath = (shopId: string, id: string) => `${base(shopId)}/invoices/${encodeURIComponent(id)}`;
export const listCashflowInvoices = (c: ApiClient, shopId: string) => c.get(`${base(shopId)}/invoices`, listInvoicesResponseSchema);
export const createCashflowInvoice = (c: ApiClient, shopId: string, body: CreateInvoiceRequest) => c.post(`${base(shopId)}/invoices`, body, invoiceSchema);
export const payCashflowInvoice = (c: ApiClient, shopId: string, id: string, body: { account_id: string }) => c.post(`${invoicePath(shopId, id)}/pay`, body, invoiceSchema);
export const cancelCashflowInvoice = (c: ApiClient, shopId: string, id: string) => c.post(`${invoicePath(shopId, id)}/cancel`, {}, invoiceSchema);

const statementPath = (shopId: string, accountId: string) => `${base(shopId)}/accounts/${encodeURIComponent(accountId)}/statement`;
export const getCashflowStatement = (c: ApiClient, shopId: string, accountId: string) => c.get(statementPath(shopId, accountId), statementSchema);
export const importCashflowStatement = (c: ApiClient, shopId: string, accountId: string, body: ImportStatementRequest) => c.post(statementPath(shopId, accountId), body, statementSchema);
export const matchCashflowLine = (c: ApiClient, shopId: string, lineId: string, body: { journal_id: string }) =>
  c.post(`${base(shopId)}/statement-lines/${encodeURIComponent(lineId)}/match`, body, statementSchema);

export const listCashflowApiKeys = (c: ApiClient, shopId: string) => c.get(`${base(shopId)}/api-keys`, listApiKeysResponseSchema);
export const createCashflowApiKey = (c: ApiClient, shopId: string, body: CreateApiKeyRequest) => c.post(`${base(shopId)}/api-keys`, body, createApiKeyResponseSchema);
export const revokeCashflowApiKey = (c: ApiClient, shopId: string, id: string) => c.post(`${base(shopId)}/api-keys/${encodeURIComponent(id)}/revoke`, {}, revokeApiKeyResponseSchema);
export const startCashflowOnly = (c: ApiClient, shopId: string) => c.post(`${base(shopId)}/start-only`, {}, startCashflowOnlyResponseSchema);
