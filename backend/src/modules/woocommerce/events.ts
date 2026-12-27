/** Outbox event: read one page of a store's products and stock (phase 195). Ids and numbers only. */
export const WOOCOMMERCE_IMPORT_EVENT = "woocommerce.import";
export const wooImportEvent = (shopId: string, accountId: string, run: string, page: number) => ({
  shopId,
  eventType: WOOCOMMERCE_IMPORT_EVENT,
  idempotencyKey: `woocommerce.import:${accountId}:${run}:${page}`,
  aggregateType: "integration_account",
  aggregateId: accountId,
  threadKey: accountId,
  payload: { account_id: accountId, run, page },
});

export const WOOCOMMERCE_PRODUCT_EVENT = "woocommerce.product";
export const WOOCOMMERCE_REGISTER_EVENT = "woocommerce.webhooks";

export const wooProductEvent = (shopId: string, accountId: string, productId: number, webhookEventId: string) => ({
  shopId,
  eventType: WOOCOMMERCE_PRODUCT_EVENT,
  idempotencyKey: `woocommerce.product:${webhookEventId}`,
  aggregateType: "integration_account",
  aggregateId: accountId,
  threadKey: accountId,
  payload: { account_id: accountId, product_id: productId },
});

export const wooRegisterEvent = (shopId: string, accountId: string, run: string) => ({
  shopId,
  eventType: WOOCOMMERCE_REGISTER_EVENT,
  idempotencyKey: `woocommerce.webhooks:${accountId}:${run}`,
  aggregateType: "integration_account",
  aggregateId: accountId,
  threadKey: accountId,
  payload: { account_id: accountId },
});
