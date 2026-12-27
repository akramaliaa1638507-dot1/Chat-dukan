/** Outbox event (phase 201): write the order sheet of one connection again. Ids only. */
export const GOOGLE_SHEETS_SYNC_EVENT = "google_sheets.sync";

export const sheetsSyncEvent = (shopId: string, accountId: string, run: string) => ({
  shopId,
  eventType: GOOGLE_SHEETS_SYNC_EVENT,
  idempotencyKey: `google_sheets.sync:${accountId}:${run}`,
  aggregateType: "integration_account",
  aggregateId: accountId,
  threadKey: accountId,
  payload: { account_id: accountId },
});
