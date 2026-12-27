import { PermanentJobError, RetryLaterError } from "../../jobs/errors.js";
import type { Outbox } from "../../jobs/outbox.js";
import type { OutboxHandler } from "../../jobs/registry.js";
import type { TxRunner } from "../../db/pool.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import { SheetError } from "./api.js";
import type { GoogleSheetsApi } from "./api.js";
import { GoogleError } from "./client.js";
import { parseRefreshToken } from "./connection.js";
import { sheetsSyncEvent } from "./events.js";
import { SHEET_MAX_ORDERS, buildSheetValues } from "./rows.js";

/** Writes the newest orders over the sheet. Safe to repeat: no row is appended. */
export function createSheetsSyncHandler(deps: { api: GoogleSheetsApi; credentials: Pick<CredentialStore, "get">; app: { clientId: string; clientSecret: string } }): OutboxHandler {
  return async (ctx) => {
    const accountId = ctx.event.payload["account_id"];
    if (typeof accountId !== "string") throw new PermanentJobError("bad google sheets event");

    const found = await ctx.inTx(async (q) => {
      const { rows: accounts } = await q.query<{ sheet: string | null; timezone: string }>(
        `select a.capabilities->>'spreadsheet_id' as sheet, s.timezone
           from public.integration_accounts a join public.shops s on s.id = a.shop_id
          where a.id = $1 and a.provider_key = 'google_sheets' and a.status = 'connected'`,
        [accountId],
      );
      const account = accounts[0];
      if (!account) return null;
      const { rows: orders } = await q.query<{ number: string; created_at: Date; status: string; items: string; total: string; currency: string }>(
        `select o.order_number as number, o.created_at, o.status, o.total_minor as total, o.currency,
                coalesce((select string_agg(i.product_name_snapshot || coalesce(' (' || nullif(i.variant_name_snapshot, '') || ')', '') || ' x' || i.quantity, ', ' order by i.created_at, i.id)
                            from public.order_items i where i.shop_id = o.shop_id and i.order_id = o.id), '') as items
           from public.orders o
          where o.shop_id = $1 and o.status in ('accepted', 'confirmed', 'fulfilling', 'completed', 'cancelled')
          order by o.order_number desc limit ${SHEET_MAX_ORDERS}`,
        [ctx.shopId],
      );
      return { ...account, orders };
    });
    if (!found) return;

    const fail = (code: string, stop: boolean) =>
      ctx.inTx(async (q) => {
        await q.query("update public.integration_accounts set status = case when $3 then 'error' else status end, last_error = $2 where id = $1 and status = 'connected'", [accountId, code, stop]);
      });
    const refreshToken = parseRefreshToken(await deps.credentials.get(ctx.shopId, accountId, { type: "system" }));
    if (!refreshToken) return void (await fail("reconnect_needed", true));

    const values = buildSheetValues(
      found.orders.map((o) => ({ orderNumber: Number(o.number), createdAt: o.created_at, status: o.status, items: o.items, totalMinor: Number(o.total), currency: o.currency.trim() })),
      found.timezone,
    );
    try {
      const token = await deps.api.accessToken({ ...deps.app, refreshToken });
      let sheet = found.sheet;
      if (!sheet) {
        const created = await deps.api.createSheet(token);
        // Keep the first id written, so two runs cannot end up using two sheets.
        sheet = await ctx.inTx(async (q) => {
          const { rows } = await q.query<{ sheet: string }>(
            `update public.integration_accounts
                set capabilities = case when capabilities ? 'spreadsheet_id' then capabilities else capabilities || jsonb_build_object('spreadsheet_id', $2::text) end
              where id = $1 returning capabilities->>'spreadsheet_id' as sheet`,
            [accountId, created],
          );
          return rows[0]?.sheet ?? created;
        });
      }
      await deps.api.writeRows(token, sheet, values);
    } catch (err) {
      if (err instanceof GoogleError) {
        if (err.kind === "rejected") return void (await fail("reconnect_needed", true));
        throw new RetryLaterError("google unavailable", 120);
      }
      if (!(err instanceof SheetError)) throw err;
      if (err.kind === "unavailable") throw new RetryLaterError("google sheets unavailable", 120);
      if (err.kind === "missing") {
        // Deleted, or a different Google account was connected: forget it and make a new one.
        await ctx.inTx(async (q) => {
          await q.query("update public.integration_accounts set capabilities = capabilities - 'spreadsheet_id' where id = $1", [accountId]);
        });
        throw new RetryLaterError("google sheet is gone", 60);
      }
      return void (await fail(err.kind === "refused" ? "sheet_refused" : "sheet_changed", false));
    }
    await ctx.inTx(async (q) => {
      await q.query("update public.integration_accounts set last_sync_at = now(), last_error = null where id = $1", [accountId]);
    });
  };
}

const PAGE = 200;

/** Every hour: queue a fresh write for every connected sheet. */
export async function runGoogleSheetsSync(deps: { tx: TxRunner; outbox: Pick<Outbox, "enqueue">; now?: () => number }, signal: AbortSignal): Promise<Record<string, number>> {
  const run = `hour-${new Date((deps.now ?? Date.now)()).toISOString().slice(0, 13)}`;
  let after: string | null = null;
  let queued = 0;
  for (;;) {
    const cursor: string | null = after;
    const page: { shop_id: string; account_id: string }[] = await deps.tx.inJobTx(null, async (q) => (await q.query<{ shop_id: string; account_id: string }>("select shop_id, account_id from private.google_sheets_sync_page($1, $2)", [cursor, PAGE])).rows);
    for (const row of page) {
      if (signal.aborted) return { queued, aborted: 1 };
      await deps.tx.inJobTx(row.shop_id, (q) => deps.outbox.enqueue(q, sheetsSyncEvent(row.shop_id, row.account_id, run)));
      queued += 1;
    }
    after = page[page.length - 1]?.account_id ?? null;
    if (page.length < PAGE) return { queued };
  }
}
