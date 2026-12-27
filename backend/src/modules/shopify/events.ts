/** Outbox event: read one page of a store's products and stock (phase 186). Ids only. */
export const SHOPIFY_IMPORT_EVENT = "shopify.import";
export const importEvent = (shopId: string, accountId: string, run: string, after: string) => ({
  shopId,
  eventType: SHOPIFY_IMPORT_EVENT,
  idempotencyKey: `shopify.import:${accountId}:${run}:${after}`,
  aggregateType: "integration_account",
  aggregateId: accountId,
  threadKey: accountId,
  payload: { account_id: accountId, run, after },
});

const STOCK_WINDOW_MS = 15 * 60_000;

/** Many stock changes in one window become one read, after the window ends. */
export const stockRefreshEvent = (shopId: string, accountId: string, nowMs: number) => {
  const window = Math.floor(nowMs / STOCK_WINDOW_MS);
  return { ...importEvent(shopId, accountId, `stock-${window}`, "0"), availableAt: new Date((window + 1) * STOCK_WINDOW_MS) };
};
