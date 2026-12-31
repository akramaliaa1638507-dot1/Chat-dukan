import { statementKeys, suggestMatches } from "@chatdukan/shared";
import type { CashflowStatement, ImportStatementRequest, CashflowAccount, CashflowBalances, CashflowExpense, CreateAccountRequest, CreateExpenseRequest, CashflowInvoice, CreateInvoiceRequest } from "@chatdukan/shared";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";

/** Phases 279: the merchant's CashFlow books. Every statement runs in the shop's transaction (row security on). */
export interface CashflowService {
  summary(userId: string, shopId: string): Promise<CashflowBalances[]>;
  accounts(userId: string, shopId: string): Promise<CashflowAccount[]>;
  createAccount(userId: string, shopId: string, body: CreateAccountRequest): Promise<CashflowAccount>;
  expenses(userId: string, shopId: string): Promise<CashflowExpense[]>;
  createExpense(userId: string, shopId: string, body: CreateExpenseRequest): Promise<CashflowExpense>;
  payExpense(userId: string, shopId: string, expenseId: string, accountId: string): Promise<CashflowExpense>;
  cancelExpense(userId: string, shopId: string, expenseId: string): Promise<CashflowExpense>;
  invoices(userId: string, shopId: string): Promise<CashflowInvoice[]>;
  createInvoice(userId: string, shopId: string, body: CreateInvoiceRequest): Promise<CashflowInvoice>;
  payInvoice(userId: string, shopId: string, invoiceId: string, accountId: string): Promise<CashflowInvoice>;
  cancelInvoice(userId: string, shopId: string, invoiceId: string): Promise<CashflowInvoice>;
  statement(userId: string, shopId: string, accountId: string): Promise<CashflowStatement>;
  importStatement(userId: string, shopId: string, accountId: string, body: ImportStatementRequest): Promise<CashflowStatement>;
  matchLine(userId: string, shopId: string, lineId: string, journalId: string): Promise<CashflowStatement>;
  startOnly(userId: string, shopId: string): Promise<void>;
}

const off = (): Promise<never> => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured"));
export const unavailableCashflowService: CashflowService = {
  summary: off, accounts: off, createAccount: off, expenses: off, createExpense: off, payExpense: off, cancelExpense: off,
  invoices: off, createInvoice: off, payInvoice: off, cancelInvoice: off,
  statement: off, importStatement: off, matchLine: off,
  startOnly: off,
};

const EXPENSE = "id, category, amount_minor, currency, spent_at, paid_at, cancelled_at";
type Row = Record<string, unknown>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v));
const expenseOf = (r: Row): CashflowExpense => ({
  id: String(r["id"]),
  category: r["category"] as CashflowExpense["category"],
  amount_minor: Number(r["amount_minor"]),
  currency: String(r["currency"]),
  spent_at: iso(r["spent_at"]) as string,
  paid_at: iso(r["paid_at"]),
  cancelled_at: iso(r["cancelled_at"]),
});

const INVOICE = "id, number, customer_name, currency, total_minor, issued_at, receipt_number, paid_at, cancelled_at";
const invoiceOf = (r: Row): CashflowInvoice => ({
  id: String(r["id"]),
  number: Number(r["number"]),
  customer_name: String(r["customer_name"]),
  currency: String(r["currency"]),
  total_minor: Number(r["total_minor"]),
  issued_at: iso(r["issued_at"]) as string,
  receipt_number: r["receipt_number"] === null ? null : Number(r["receipt_number"]),
  paid_at: iso(r["paid_at"]),
  cancelled_at: iso(r["cancelled_at"]),
});

export function createCashflowService(deps: { tx: TxRunner }): CashflowService {
  /** The shop's plan must include CashFlow (row security says the same; this gives a clear answer). */
  const run = <T>(userId: string, shopId: string, fn: (q: Queryable) => Promise<T>): Promise<T> =>
    deps.tx.inShopTx(userId, shopId, async (q) => {
      const has = await q.query("select private.shop_has_product($1, 'cashflow') as ok", [shopId]);
      if ((has.rows[0] as Row | undefined)?.["ok"] !== true) throw new HttpError(403, "forbidden", "The plan of this shop does not include CashFlow");
      try {
        return await fn(q);
      } catch (e) {
        // The database refuses a write, for example after a CashFlow trial has ended (phase 286).
        if ((e as { code?: unknown } | null)?.code === "42501") throw new HttpError(403, "forbidden", "You may not record this. A CashFlow trial may have ended.");
        throw e;
      }
    });
  const one = (rows: unknown[]): CashflowExpense => {
    const row = rows[0] as Row | undefined;
    if (!row) throw new HttpError(409, "version_conflict", "The expense cannot be changed");
    return expenseOf(row);
  };

  const invoice = async (q: Queryable, shopId: string, id: string): Promise<CashflowInvoice> => {
    const res = await q.query(`select ${INVOICE} from public.cf_invoices where shop_id = $1 and id = $2`, [shopId, id]);
    const row = res.rows[0] as Row | undefined;
    if (!row) throw new HttpError(404, "not_found", "Invoice not found");
    return invoiceOf(row);
  };
  const moved = async (q: Queryable, sql: string, params: unknown[], shopId: string, id: string): Promise<CashflowInvoice> => {
    const res = await q.query(sql, params);
    if ((res.rows[0] as Row | undefined)?.["ok"] !== true) throw new HttpError(409, "version_conflict", "The invoice cannot be changed");
    return invoice(q, shopId, id);
  };

  const statementOf = async (q: Queryable, shopId: string, accountId: string): Promise<CashflowStatement> => {
    const account = await q.query("select kind from public.cf_accounts where shop_id = $1 and id = $2", [shopId, accountId]);
    if (!account.rows[0]) throw new HttpError(404, "not_found", "Account not found");
    const lines = (
      await q.query(
        `select id, to_char(line_date, 'YYYY-MM-DD') as date, amount_minor, reference, matched_journal_id from public.cf_statement_lines
          where shop_id = $1 and account_id = $2 order by line_date desc, created_at limit 500`,
        [shopId, accountId],
      )
    ).rows as Row[];
    // Books of this KIND of account that no line has taken yet, three days around the statement's dates.
    const books = (
      await q.query(
        `with r as (select min(line_date) - 3 as a, max(line_date) + 3 as b from public.cf_statement_lines where shop_id = $1 and account_id = $2)
         select j.id, to_char(j.occurred_at at time zone s.timezone, 'YYYY-MM-DD') as date,
                sum(case e.side when 'debit' then e.amount_minor else -e.amount_minor end) as amount
           from public.cf_journals j
           join public.cf_entries e on e.shop_id = j.shop_id and e.journal_id = j.id and e.account = $3
           join public.shops s on s.id = j.shop_id and s.default_currency = j.currency
           cross join r
          where j.shop_id = $1 and (j.occurred_at at time zone s.timezone)::date between r.a and r.b
            and j.posting_kind <> 'reversal'
            and not exists (select 1 from public.cf_journals x where x.shop_id = j.shop_id and x.reverses_journal_id = j.id)
            and not exists (select 1 from public.cf_statement_lines l where l.shop_id = $1 and l.account_id = $2 and l.matched_journal_id = j.id)
          group by j.id, s.timezone order by j.occurred_at limit 1000`,
        [shopId, accountId, (account.rows[0] as Row)["kind"]],
      )
    ).rows.map((r) => ({ journalId: String((r as Row)["id"]), date: String((r as Row)["date"]), amountMinor: Number((r as Row)["amount"]) }));
    const open = lines.filter((l) => l["matched_journal_id"] === null);
    const suggested = suggestMatches(open.map((l) => ({ date: String(l["date"]), amountMinor: Number(l["amount_minor"]), reference: "" })), books);
    const byLine = new Map(open.map((l, i) => [String(l["id"]), suggested[i] ?? null]));
    const taken = new Set(suggested);
    return {
      lines: lines.map((l) => ({
        id: String(l["id"]), date: String(l["date"]), amount_minor: Number(l["amount_minor"]), reference: String(l["reference"]),
        matched: l["matched_journal_id"] !== null, suggested_journal_id: byLine.get(String(l["id"])) ?? null,
      })),
      unmatched_books: books.filter((b) => !taken.has(b.journalId)).map((b) => ({ journal_id: b.journalId, date: b.date, amount_minor: b.amountMinor })),
    };
  };

  return {
    startOnly: (userId, shopId) =>
      deps.tx.inShopTx(userId, shopId, async (q) => {
        try {
          await q.query("select private.cf_start_only($1)", [shopId]);
        } catch (e) {
          if ((e as { code?: unknown } | null)?.code === "CD182") throw new HttpError(409, "version_conflict", "Only a new shop can start as CashFlow only");
          throw e;
        }
      }),
    statement: (userId, shopId, accountId) => run(userId, shopId, (q) => statementOf(q, shopId, accountId)),
    importStatement: (userId, shopId, accountId, body) =>
      run(userId, shopId, async (q) => {
        const keys = statementKeys(body.lines.map((l) => ({ date: l.date, amountMinor: l.amount_minor, reference: l.reference })));
        const rows = body.lines.map((l, i) => ({ d: l.date, a: l.amount_minor, r: l.reference, k: keys[i] }));
        await statementOf(q, shopId, accountId); // 404 for an account that is not the shop's
        await q.query(
          `insert into public.cf_statement_lines (shop_id, account_id, line_date, amount_minor, reference, dedupe_key)
           select $1, $2, x.d, x.a, x.r, x.k from jsonb_to_recordset($3::jsonb) as x(d date, a bigint, r text, k text)
           on conflict (shop_id, account_id, dedupe_key) do nothing`,
          [shopId, accountId, JSON.stringify(rows)],
        );
        return statementOf(q, shopId, accountId);
      }),
    matchLine: (userId, shopId, lineId, journalId) =>
      run(userId, shopId, async (q) => {
        const res = await q.query(
          "update public.cf_statement_lines set matched_journal_id = $3, matched_at = now() where shop_id = $1 and id = $2 and matched_journal_id is null returning account_id",
          [shopId, lineId, journalId],
        );
        const row = res.rows[0] as Row | undefined;
        if (!row) throw new HttpError(409, "version_conflict", "The line cannot be matched");
        return statementOf(q, shopId, String(row["account_id"]));
      }),
    invoices: (userId, shopId) =>
      run(userId, shopId, async (q) => {
        const res = await q.query(`select ${INVOICE} from public.cf_invoices where shop_id = $1 order by number desc limit 100`, [shopId]);
        return (res.rows as Row[]).map(invoiceOf);
      }),
    createInvoice: (userId, shopId, body) =>
      run(userId, shopId, async (q) => {
        const lines = body.lines.map((l) => ({ description: l.description, quantity: l.quantity, unitMinor: l.unit_minor }));
        const res = await q.query("select private.cf_issue_invoice($1, $2, $3::jsonb, $4) as id", [shopId, body.customer_name, JSON.stringify(lines), body.idempotency_key]);
        return invoice(q, shopId, String((res.rows[0] as Row)["id"]));
      }),
    payInvoice: (userId, shopId, invoiceId, accountId) =>
      run(userId, shopId, (q) => moved(q, "select private.cf_pay_invoice($1, $2, $3) as ok", [shopId, invoiceId, accountId], shopId, invoiceId)),
    cancelInvoice: (userId, shopId, invoiceId) =>
      run(userId, shopId, (q) => moved(q, "select private.cf_cancel_invoice($1, $2) as ok", [shopId, invoiceId], shopId, invoiceId)),
    summary: (userId, shopId) =>
      run(userId, shopId, async (q) => {
        // Balances are all time; income, refunds and expense are the current month in the shop's time zone.
        const res = await q.query(
          `with s as (select timezone from public.shops where id = $1),
                l as (select j.currency, e.account, case e.side when 'debit' then e.amount_minor else -e.amount_minor end as d,
                             date_trunc('month', j.occurred_at at time zone s.timezone) = date_trunc('month', now() at time zone s.timezone) as this_month
                        from public.cf_entries e join public.cf_journals j on j.shop_id = e.shop_id and j.id = e.journal_id cross join s
                       where e.shop_id = $1)
           select currency,
             coalesce(sum(d) filter (where account = 'cash'), 0) as cash,
             coalesce(sum(d) filter (where account = 'bank'), 0) as bank,
             coalesce(sum(d) filter (where account = 'wallet'), 0) as wallet,
             coalesce(sum(d) filter (where account = 'receivable'), 0) as receivable,
             coalesce(-sum(d) filter (where account = 'payable'), 0) as payable,
             coalesce(-sum(d) filter (where account = 'income' and this_month), 0) as month_income,
             coalesce(sum(d) filter (where account = 'refunds' and this_month), 0) as month_refunds,
             coalesce(sum(d) filter (where account in ('expense', 'fees') and this_month), 0) as month_expense
           from l group by currency order by currency`,
          [shopId],
        );
        return (res.rows as Row[]).map((r) => ({
          currency: String(r["currency"]),
          cash: Number(r["cash"]), bank: Number(r["bank"]), wallet: Number(r["wallet"]),
          receivable: Number(r["receivable"]), payable: Number(r["payable"]),
          month_income: Number(r["month_income"]), month_refunds: Number(r["month_refunds"]), month_expense: Number(r["month_expense"]),
        }));
      }),
    accounts: (userId, shopId) =>
      run(userId, shopId, async (q) => {
        const res = await q.query("select id, kind, name, active from public.cf_accounts where shop_id = $1 order by name limit 100", [shopId]);
        return res.rows as CashflowAccount[];
      }),
    createAccount: (userId, shopId, body) =>
      run(userId, shopId, async (q) => {
        const res = await q.query(
          "insert into public.cf_accounts (shop_id, kind, name) values ($1, $2, $3) on conflict (shop_id, name) do nothing returning id, kind, name, active",
          [shopId, body.kind, body.name],
        );
        const row = res.rows[0] as CashflowAccount | undefined;
        if (!row) throw new HttpError(409, "version_conflict", "An account with this name exists");
        return row;
      }),
    expenses: (userId, shopId) =>
      run(userId, shopId, async (q) => {
        const res = await q.query(`select ${EXPENSE} from public.cf_expenses where shop_id = $1 order by spent_at desc limit 100`, [shopId]);
        return (res.rows as Row[]).map(expenseOf);
      }),
    createExpense: (userId, shopId, body) =>
      run(userId, shopId, async (q) => {
        const made = await q.query(
          `insert into public.cf_expenses (shop_id, category, amount_minor, currency, paid_account_id, paid_at, idempotency_key)
           select $1, $2, $3, s.default_currency, $4::uuid, case when $4::uuid is null then null else now() end, $5 from public.shops s where s.id = $1
           on conflict (shop_id, idempotency_key) do nothing returning ${EXPENSE}`,
          [shopId, body.category, body.amount_minor, body.paid_account_id ?? null, body.idempotency_key],
        );
        if (made.rows[0]) return expenseOf(made.rows[0] as Row);
        const old = one((await q.query(`select ${EXPENSE} from public.cf_expenses where shop_id = $1 and idempotency_key = $2`, [shopId, body.idempotency_key])).rows);
        if (old.amount_minor !== body.amount_minor || old.category !== body.category) throw new HttpError(409, "version_conflict", "This key was used for another expense");
        return old;
      }),
    payExpense: (userId, shopId, expenseId, accountId) =>
      run(userId, shopId, async (q) =>
        one((await q.query(`update public.cf_expenses set paid_account_id = $3, paid_at = now() where shop_id = $1 and id = $2 and paid_at is null and cancelled_at is null returning ${EXPENSE}`, [shopId, expenseId, accountId])).rows),
      ),
    cancelExpense: (userId, shopId, expenseId) =>
      run(userId, shopId, async (q) =>
        one((await q.query(`update public.cf_expenses set cancelled_at = now() where shop_id = $1 and id = $2 and cancelled_at is null returning ${EXPENSE}`, [shopId, expenseId])).rows),
      ),
  };
}
