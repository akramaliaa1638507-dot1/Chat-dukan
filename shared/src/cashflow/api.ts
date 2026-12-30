import { z } from "zod";

export const EXPENSE_CATEGORIES = ["stock", "rent", "salary", "utilities", "transport", "marketing", "tax", "other"] as const;
export const ACCOUNT_KINDS = ["cash", "bank", "wallet"] as const;

const id = z.string().uuid();
const amount = z.number().int().min(1).max(1_000_000_000_000);

export const createAccountRequestSchema = z.object({ kind: z.enum(ACCOUNT_KINDS), name: z.string().trim().min(1).max(60) }).strict();
export const createExpenseRequestSchema = z
  .object({
    category: z.enum(EXPENSE_CATEGORIES),
    amount_minor: amount,
    /** Left out when the bill is not paid yet. */
    paid_account_id: id.optional(),
    idempotency_key: z.string().min(8).max(100),
  })
  .strict();
export const payExpenseRequestSchema = z.object({ account_id: id }).strict();

export const accountSchema = z.object({ id, kind: z.enum(ACCOUNT_KINDS), name: z.string(), active: z.boolean() });
export const listAccountsResponseSchema = z.object({ accounts: z.array(accountSchema) });
export const expenseSchema = z.object({
  id,
  category: z.enum(EXPENSE_CATEGORIES),
  amount_minor: z.number().int(),
  currency: z.string(),
  spent_at: z.string(),
  paid_at: z.string().nullable(),
  cancelled_at: z.string().nullable(),
});
export const listExpensesResponseSchema = z.object({ expenses: z.array(expenseSchema) });

export const balancesSchema = z.object({
  currency: z.string(),
  cash: z.number().int(),
  bank: z.number().int(),
  wallet: z.number().int(),
  receivable: z.number().int(),
  payable: z.number().int(),
  month_income: z.number().int(),
  month_refunds: z.number().int(),
  month_expense: z.number().int(),
});
export const cashflowSummarySchema = z.object({ balances: z.array(balancesSchema) });

export const createInvoiceRequestSchema = z
  .object({
    customer_name: z.string().trim().min(1).max(80),
    lines: z
      .array(z.object({ description: z.string().trim().min(1).max(120), quantity: z.number().int().min(1).max(100_000), unit_minor: amount }).strict())
      .min(1)
      .max(50),
    idempotency_key: z.string().min(8).max(100),
  })
  .strict();
export const invoiceSchema = z.object({
  id,
  number: z.number().int(),
  customer_name: z.string(),
  currency: z.string(),
  total_minor: z.number().int(),
  issued_at: z.string(),
  receipt_number: z.number().int().nullable(),
  paid_at: z.string().nullable(),
  cancelled_at: z.string().nullable(),
});
export const listInvoicesResponseSchema = z.object({ invoices: z.array(invoiceSchema) });

export type CreateInvoiceRequest = z.infer<typeof createInvoiceRequestSchema>;
export type CashflowInvoice = z.infer<typeof invoiceSchema>;
export const importStatementRequestSchema = z
  .object({
    lines: z
      .array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), amount_minor: z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000).refine((n) => n !== 0), reference: z.string().max(60) }).strict())
      .min(1)
      .max(500),
  })
  .strict();
export const matchStatementRequestSchema = z.object({ journal_id: id }).strict();
export const statementSchema = z.object({
  lines: z.array(z.object({ id, date: z.string(), amount_minor: z.number().int(), reference: z.string(), matched: z.boolean(), suggested_journal_id: id.nullable() })),
  /** Money in the books that no statement line explains, inside the statement's dates. */
  unmatched_books: z.array(z.object({ journal_id: id, date: z.string(), amount_minor: z.number().int() })),
});

export type ImportStatementRequest = z.infer<typeof importStatementRequestSchema>;
export type CashflowStatement = z.infer<typeof statementSchema>;
export const createApiKeyRequestSchema = z.object({ name: z.string().trim().min(1).max(60), can_write: z.boolean() }).strict();
export const apiKeySchema = z.object({ id, name: z.string(), can_write: z.boolean(), created_at: z.string(), revoked_at: z.string().nullable() });
export const listApiKeysResponseSchema = z.object({ keys: z.array(apiKeySchema) });
export const createApiKeyResponseSchema = z.object({ key: apiKeySchema, secret: z.string() });
export const revokeApiKeyResponseSchema = z.object({ revoked: z.boolean() });
export const createApiExpenseRequestSchema = z.object({ category: z.enum(EXPENSE_CATEGORIES), amount_minor: amount, account_id: id.optional() }).strict();

export type CreateApiKeyRequest = z.infer<typeof createApiKeyRequestSchema>;
export type CashflowApiKey = z.infer<typeof apiKeySchema>;
export type CreateApiExpenseRequest = z.infer<typeof createApiExpenseRequestSchema>;
export const startCashflowOnlyResponseSchema = z.object({ started: z.boolean() });

export type CreateAccountRequest = z.infer<typeof createAccountRequestSchema>;
export type CreateExpenseRequest = z.infer<typeof createExpenseRequestSchema>;
export type CashflowAccount = z.infer<typeof accountSchema>;
export type CashflowExpense = z.infer<typeof expenseSchema>;
export type CashflowBalances = z.infer<typeof balancesSchema>;
