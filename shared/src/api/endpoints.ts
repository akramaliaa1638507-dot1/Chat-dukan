import { meResponseSchema, securityResponseSchema } from "../schemas/me.js";
import type { MeResponse, SecurityResponse } from "../schemas/me.js";
import { countriesResponseSchema } from "../schemas/registry.js";
import type { CountriesResponse } from "../schemas/registry.js";
import { healthResponseSchema } from "../schemas/health.js";
import type { HealthResponse } from "../schemas/health.js";
import { myShopsResponseSchema, shopMembershipSchema } from "../schemas/shop.js";
import type { CreateShopRequest, MyShopsResponse, ShopMembership } from "../schemas/shop.js";
import { dataRequestPageSchema, privacySettingsResponseSchema } from "../schemas/privacy.js";
import type {
  DataRequestPage,
  PrivacySettingsResponse,
  UpdatePrivacySettingsRequest,
} from "../schemas/privacy.js";
import { onboardingStateSchema } from "../schemas/onboarding.js";
import type { OnboardingState } from "../schemas/onboarding.js";
import type { OnboardingStep } from "../onboarding/spec.js";
import { importResultSchema } from "../schemas/catalog-import.js";
import type { ImportProductsRequest, ImportResult } from "../schemas/catalog-import.js";
import {
  categoryDetailSchema,
  categoryListSchema,
  productPageSchema,
  productSchema,
  unitListSchema,
} from "../schemas/catalog.js";
import type {
  CategoryDetail,
  CategoryList,
  CatalogUnit,
  ListCategoriesQuery,
  CreateProductRequest,
  CreateVariantRequest,
  ListProductsQuery,
  Product,
  ProductPage,
  UpdateProductRequest,
  UpdateVariantRequest,
} from "../schemas/catalog.js";
import {
  adjustStockResultSchema,
  inventoryPageSchema,
  movementPageSchema,
} from "../schemas/inventory.js";
import type {
  AdjustStockRequest,
  AdjustStockResult,
  InventoryPage,
  ListInventoryQuery,
  ListMovementsQuery,
  MovementPage,
} from "../schemas/inventory.js";
import { catalogPageStateSchema, publicCatalogPageSchema } from "../schemas/public-catalog.js";
import type {
  CatalogPageState,
  PublicCatalogPage,
  PublicCatalogQuery,
  SetCatalogPageRequest,
} from "../schemas/public-catalog.js";
import { settingsResponseSchema } from "../schemas/settings.js";
import type { SettingsResponse, UpdateSettingsRequest } from "../schemas/settings.js";
import {
  completeRefundResponseSchema,
  listRefundsResponseSchema,
  refundSchema,
} from "../refunds/api.js";
import {
  convertRecommendationResponseSchema,
  listRecommendationsResponseSchema,
  recommendationSchema,
} from "../ai-recommendations/api.js";
import type {
  ConvertRecommendationRequest,
  RecommendationResponse,
} from "../ai-recommendations/api.js";
import { followupDoneResponseSchema, listFollowupsResponseSchema } from "../ai-followups/api.js";
import { listAiNotesResponseSchema } from "../ai-notes/api.js";
import { assistantSetupSchema } from "../ai-setup/api.js";
import type { AssistantSetupResponse, SetAssistantRequest } from "../ai-setup/api.js";
import {
  deliveryHistoryResponseSchema,
  deliverySchema,
  listDeliveriesResponseSchema,
  openDeliveryResponseSchema,
  recordCashResponseSchema,
} from "../deliveries/api.js";
import type {
  AssignDeliveryRequest,
  CancelDeliveryRequest,
  DeliveryHistoryResponse,
  DeliveryResponse,
  FailDeliveryRequest,
  ListDeliveriesResponse,
  OpenDeliveryRequest,
  OpenDeliveryResponse,
  RecordCashRequest,
  RecordCashResponse,
  StepDeliveryRequest,
} from "../deliveries/api.js";
import { z } from "zod";
import {
  customerAddressSchema,
  customerDetailSchema,
  customerPageSchema,
} from "../schemas/customers.js";
import type {
  CreateAddressRequest,
  CreateCustomerRequest,
  CustomerAddress,
  CustomerDetail,
  CustomerPage,
  ListCustomersQuery,
  UpdateAddressRequest,
  UpdateCustomerRequest,
} from "../schemas/customers.js";
import {
  conversationPageSchema,
  conversationSummarySchema,
  mediaLinkSchema,
  messagePageSchema,
  sendMessageResultSchema,
} from "../schemas/conversations.js";
import type {
  ConversationPage,
  ConversationSummary,
  ListConversationsQuery,
  ListMessagesQuery,
  MediaLink,
  MessagePage,
  SendMessageRequest,
  SendMessageResult,
  UpdateConversationRequest,
} from "../schemas/conversations.js";
import type { ApiClient } from "./client.js";

/** Infrastructure route, outside /v1 (no auth). */
export function getHealth(client: ApiClient): Promise<HealthResponse> {
  return client.get("/health", healthResponseSchema);
}

/** Public registry data plus the server's decision about which countries are enabled. */
export function getCountries(client: ApiClient): Promise<CountriesResponse> {
  return client.get("/v1/config/countries", countriesResponseSchema);
}

export function getMe(client: ApiClient): Promise<MeResponse> {
  return client.get("/v1/me", meResponseSchema);
}

/** Whether this session may use the API yet (second factor, verified email). Works with a password-only token. */
export function getSecurity(client: ApiClient): Promise<SecurityResponse> {
  return client.get("/v1/me/security", securityResponseSchema);
}

/** Every shop the signed-in user belongs to, with the user's role and permissions in each. */
export function getMyShops(client: ApiClient): Promise<MyShopsResponse> {
  return client.get("/v1/me/shops", myShopsResponseSchema);
}

/** Creates a shop. The caller becomes its owner. Country defaults come from the server. */
export function createShop(
  client: ApiClient,
  body: CreateShopRequest,
  idempotencyKey?: string,
): Promise<ShopMembership> {
  return client.post(
    "/v1/shops",
    body,
    shopMembershipSchema,
    idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
  );
}

/** Retention settings of one shop (needs privacy.manage). `customized` is false while the defaults apply. */
export function getPrivacySettings(
  client: ApiClient,
  shopId: string,
): Promise<PrivacySettingsResponse> {
  return client.get(
    `/v1/shops/${encodeURIComponent(shopId)}/privacy/settings`,
    privacySettingsResponseSchema,
  );
}

export function updatePrivacySettings(
  client: ApiClient,
  shopId: string,
  body: UpdatePrivacySettingsRequest,
): Promise<PrivacySettingsResponse> {
  return client.put(
    `/v1/shops/${encodeURIComponent(shopId)}/privacy/settings`,
    body,
    privacySettingsResponseSchema,
  );
}

/** Newest export and deletion requests of one shop (needs privacy.manage). */
export function listDataRequests(client: ApiClient, shopId: string): Promise<DataRequestPage> {
  return client.get(
    `/v1/shops/${encodeURIComponent(shopId)}/privacy/requests?limit=10`,
    dataRequestPageSchema,
  );
}

/** The wizard of one shop: saved answers, per-step defaults, and which steps are done (needs settings.write). */
export function getOnboarding(client: ApiClient, shopId: string): Promise<OnboardingState> {
  return client.get(`/v1/shops/${encodeURIComponent(shopId)}/onboarding`, onboardingStateSchema);
}

/** Saves the answer of ONE step. The server validates it against the shop's country. */
export function saveOnboardingStep(
  client: ApiClient,
  shopId: string,
  step: OnboardingStep,
  answer: unknown,
): Promise<OnboardingState> {
  return client.put(
    `/v1/shops/${encodeURIComponent(shopId)}/onboarding/steps/${step}`,
    answer,
    onboardingStateSchema,
  );
}

/** Finishes the wizard: defaults fill the steps that have one, the shop becomes active. */
export function completeOnboarding(client: ApiClient, shopId: string): Promise<OnboardingState> {
  return client.post(
    `/v1/shops/${encodeURIComponent(shopId)}/onboarding/complete`,
    {},
    onboardingStateSchema,
  );
}

/** Settings of one shop (any member). `customized` is false while defaults are shown. */
export function getSettings(client: ApiClient, shopId: string): Promise<SettingsResponse> {
  return client.get(`/v1/shops/${encodeURIComponent(shopId)}/settings`, settingsResponseSchema);
}

/** Changes one or more sections (needs settings.write). Answers with the whole new settings. */
export function updateSettings(
  client: ApiClient,
  shopId: string,
  body: UpdateSettingsRequest,
): Promise<SettingsResponse> {
  return client.patch(
    `/v1/shops/${encodeURIComponent(shopId)}/settings`,
    body,
    settingsResponseSchema,
  );
}

const productsBase = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/products`;

/** One page of products (needs catalog.read). Only the fields that are set go into the query string. */
export function listProducts(
  client: ApiClient,
  shopId: string,
  query: Partial<ListProductsQuery> = {},
): Promise<ProductPage> {
  const params = new URLSearchParams();
  if (query.status !== undefined) params.set("status", query.status);
  if (query.category_key !== undefined) params.set("category_key", query.category_key);
  if (query.q !== undefined) params.set("q", query.q);
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.offset !== undefined) params.set("offset", String(query.offset));
  const text = params.toString();
  return client.get(`${productsBase(shopId)}${text ? `?${text}` : ""}`, productPageSchema);
}

export function getProduct(client: ApiClient, shopId: string, productId: string): Promise<Product> {
  return client.get(`${productsBase(shopId)}/${encodeURIComponent(productId)}`, productSchema);
}

/** Creates a product with its first variants (needs catalog.write). */
export function createProduct(
  client: ApiClient,
  shopId: string,
  body: CreateProductRequest,
): Promise<Product> {
  return client.post(productsBase(shopId), body, productSchema);
}

export function updateProduct(
  client: ApiClient,
  shopId: string,
  productId: string,
  body: UpdateProductRequest,
): Promise<Product> {
  return client.patch(
    `${productsBase(shopId)}/${encodeURIComponent(productId)}`,
    body,
    productSchema,
  );
}

/** Adds a variant. Answers with the whole product. */
export function addVariant(
  client: ApiClient,
  shopId: string,
  productId: string,
  body: CreateVariantRequest,
): Promise<Product> {
  return client.post(
    `${productsBase(shopId)}/${encodeURIComponent(productId)}/variants`,
    body,
    productSchema,
  );
}

/** Changes a variant (name, SKU, price, archive). Answers with the whole product. */
export function updateVariant(
  client: ApiClient,
  shopId: string,
  productId: string,
  variantId: string,
  body: UpdateVariantRequest,
): Promise<Product> {
  return client.patch(
    `${productsBase(shopId)}/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}`,
    body,
    productSchema,
  );
}

// ---------------------------------------------------------------- catalog registry (same for every shop, needs a sign-in)

export async function listCatalogUnits(client: ApiClient): Promise<CatalogUnit[]> {
  return (await client.get("/v1/catalog/units", unitListSchema)).units;
}

export function listCategories(
  client: ApiClient,
  query: Partial<ListCategoriesQuery> = {},
): Promise<CategoryList> {
  const params = new URLSearchParams();
  if (query.q !== undefined) params.set("q", query.q);
  if (query.parent_key !== undefined) params.set("parent_key", query.parent_key);
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.offset !== undefined) params.set("offset", String(query.offset));
  const text = params.toString();
  return client.get(`/v1/catalog/categories${text ? `?${text}` : ""}`, categoryListSchema);
}

/** One category with every attribute definition that applies to it (own and inherited). */
export function getCategory(client: ApiClient, categoryKey: string): Promise<CategoryDetail> {
  return client.get(
    `/v1/catalog/categories/${encodeURIComponent(categoryKey)}`,
    categoryDetailSchema,
  );
}

/**
 * Checks (dry_run true) or imports ONE batch of rows read from a CSV or Excel file (needs catalog.write). The same
 * import_id and batch_no sent again returns the stored answer and creates nothing, so a retry is always safe.
 */
export function importProducts(
  client: ApiClient,
  shopId: string,
  body: ImportProductsRequest,
): Promise<ImportResult> {
  return client.post(`${productsBase(shopId)}/import`, body, importResultSchema);
}

// ---------------------------------------------------------------- inventory

const inventoryBase = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/inventory`;

/** One page of variants with their stock (needs inventory.read). Only the fields that are set go into the query string. */
export function listInventory(
  client: ApiClient,
  shopId: string,
  query: Partial<ListInventoryQuery> = {},
): Promise<InventoryPage> {
  const params = new URLSearchParams();
  if (query.q !== undefined) params.set("q", query.q);
  if (query.out_of_stock !== undefined) params.set("out_of_stock", String(query.out_of_stock));
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.offset !== undefined) params.set("offset", String(query.offset));
  const text = params.toString();
  return client.get(`${inventoryBase(shopId)}${text ? `?${text}` : ""}`, inventoryPageSchema);
}

/** The ledger of one variant, newest first (needs inventory.read). */
export function listMovements(
  client: ApiClient,
  shopId: string,
  variantId: string,
  query: Partial<ListMovementsQuery> = {},
): Promise<MovementPage> {
  const params = new URLSearchParams();
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.offset !== undefined) params.set("offset", String(query.offset));
  const text = params.toString();
  return client.get(
    `${inventoryBase(shopId)}/${encodeURIComponent(variantId)}/movements${text ? `?${text}` : ""}`,
    movementPageSchema,
  );
}

/**
 * Sets or changes the stock of one variant (needs inventory.adjust). The same idempotency_key sent again answers
 * `replayed: true` and changes nothing, so a retry is always safe.
 */
export function adjustStock(
  client: ApiClient,
  shopId: string,
  body: AdjustStockRequest,
): Promise<AdjustStockResult> {
  return client.post(`${inventoryBase(shopId)}/adjustments`, body, adjustStockResultSchema);
}

// ---------------------------------------------------------------- public catalog page

const catalogPageBase = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/catalog-page`;

/** Whether the shop's public catalog page is on, and its slug (needs catalog.read). */
export function getCatalogPage(client: ApiClient, shopId: string): Promise<CatalogPageState> {
  return client.get(catalogPageBase(shopId), catalogPageStateSchema);
}

/** Turns the public page on or off (needs catalog.write). The same body sent again changes nothing. */
export function setCatalogPage(
  client: ApiClient,
  shopId: string,
  body: SetCatalogPageRequest,
): Promise<CatalogPageState> {
  return client.put(catalogPageBase(shopId), body, catalogPageStateSchema);
}

/**
 * The public page of a shop, for a visitor with no account. Uses the slug from the link, never a shop id. An unknown slug, a shop
 * with the page off and a suspended shop all answer the same 404, so the screen shows one "not available" text.
 */
export function getPublicCatalog(
  client: ApiClient,
  slug: string,
  query: Partial<PublicCatalogQuery> = {},
): Promise<PublicCatalogPage> {
  const params = new URLSearchParams();
  if (query.category !== undefined) params.set("category", query.category);
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.offset !== undefined) params.set("offset", String(query.offset));
  const text = params.toString();
  return client.get(
    `/v1/public/catalog/${encodeURIComponent(slug)}${text ? `?${text}` : ""}`,
    publicCatalogPageSchema,
  );
}

// ---------------------------------------------------------------- customers (phase 19)

const customersBase = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/customers`;

/** Only the keys that are set go into a query string. */
function queryText(entries: [string, string | number | boolean | undefined][]): string {
  const params = new URLSearchParams();
  for (const [k, v] of entries) if (v !== undefined) params.set(k, String(v));
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** One page of customers (needs conversations.read). */
export function listCustomers(
  client: ApiClient,
  shopId: string,
  query: Partial<ListCustomersQuery> = {},
): Promise<CustomerPage> {
  return client.get(
    `${customersBase(shopId)}${queryText([
      ["q", query.q],
      ["limit", query.limit],
      ["offset", query.offset],
    ])}`,
    customerPageSchema,
  );
}

export function getCustomer(
  client: ApiClient,
  shopId: string,
  customerId: string,
): Promise<CustomerDetail> {
  return client.get(
    `${customersBase(shopId)}/${encodeURIComponent(customerId)}`,
    customerDetailSchema,
  );
}

/** A customer typed in by a member (needs messages.send). */
export function createCustomer(
  client: ApiClient,
  shopId: string,
  body: CreateCustomerRequest,
): Promise<CustomerDetail> {
  return client.post(customersBase(shopId), body, customerDetailSchema);
}

export function updateCustomer(
  client: ApiClient,
  shopId: string,
  customerId: string,
  body: UpdateCustomerRequest,
): Promise<CustomerDetail> {
  return client.patch(
    `${customersBase(shopId)}/${encodeURIComponent(customerId)}`,
    body,
    customerDetailSchema,
  );
}

export function addCustomerAddress(
  client: ApiClient,
  shopId: string,
  customerId: string,
  body: CreateAddressRequest,
): Promise<CustomerAddress> {
  return client.post(
    `${customersBase(shopId)}/${encodeURIComponent(customerId)}/addresses`,
    body,
    customerAddressSchema,
  );
}

export function updateCustomerAddress(
  client: ApiClient,
  shopId: string,
  customerId: string,
  addressId: string,
  body: UpdateAddressRequest,
): Promise<CustomerAddress> {
  return client.patch(
    `${customersBase(shopId)}/${encodeURIComponent(customerId)}/addresses/${encodeURIComponent(addressId)}`,
    body,
    customerAddressSchema,
  );
}

export function deleteCustomerAddress(
  client: ApiClient,
  shopId: string,
  customerId: string,
  addressId: string,
): Promise<null> {
  return client.delete(
    `${customersBase(shopId)}/${encodeURIComponent(customerId)}/addresses/${encodeURIComponent(addressId)}`,
    z.null(),
  );
}

// ---------------------------------------------------------------- conversations (phase 19)

const conversationsBase = (shopId: string) =>
  `/v1/shops/${encodeURIComponent(shopId)}/conversations`;

/** The inbox: one page of conversations, newest message first (needs conversations.read). */
export function listConversations(
  client: ApiClient,
  shopId: string,
  query: Partial<ListConversationsQuery> = {},
): Promise<ConversationPage> {
  const text = queryText([
    ["status", query.status],
    ["assigned_membership_id", query.assigned_membership_id],
    ["unassigned", query.unassigned],
    ["unread", query.unread],
    ["q", query.q],
    ["limit", query.limit],
    ["offset", query.offset],
  ]);
  return client.get(`${conversationsBase(shopId)}${text}`, conversationPageSchema);
}

export function getConversation(
  client: ApiClient,
  shopId: string,
  conversationId: string,
): Promise<ConversationSummary> {
  return client.get(
    `${conversationsBase(shopId)}/${encodeURIComponent(conversationId)}`,
    conversationSummarySchema,
  );
}

/** Messages of one conversation, newest first. `before` is the id the previous page ended with. */
export function listConversationMessages(
  client: ApiClient,
  shopId: string,
  conversationId: string,
  query: Partial<ListMessagesQuery> = {},
): Promise<MessagePage> {
  return client.get(
    `${conversationsBase(shopId)}/${encodeURIComponent(conversationId)}/messages${queryText([
      ["before", query.before],
      ["limit", query.limit],
    ])}`,
    messagePageSchema,
  );
}

/** A short-lived link to the file of one message (needs conversations.read). Every call makes a new link, valid for 5 minutes (phase 22F). */
export function createMessageMediaLink(
  client: ApiClient,
  shopId: string,
  conversationId: string,
  messageId: string,
): Promise<MediaLink> {
  return client.post(
    `${conversationsBase(shopId)}/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/media-link`,
    {},
    mediaLinkSchema,
  );
}

/** A member's reply (needs messages.send). The same idempotency_key sent again answers `replayed: true` and stores nothing twice. */
export function sendConversationMessage(
  client: ApiClient,
  shopId: string,
  conversationId: string,
  body: SendMessageRequest,
): Promise<SendMessageResult> {
  return client.post(
    `${conversationsBase(shopId)}/${encodeURIComponent(conversationId)}/messages`,
    body,
    sendMessageResultSchema,
  );
}

export function updateConversation(
  client: ApiClient,
  shopId: string,
  conversationId: string,
  body: UpdateConversationRequest,
): Promise<ConversationSummary> {
  return client.patch(
    `${conversationsBase(shopId)}/${encodeURIComponent(conversationId)}`,
    body,
    conversationSummarySchema,
  );
}

export function markConversationRead(
  client: ApiClient,
  shopId: string,
  conversationId: string,
): Promise<ConversationSummary> {
  return client.post(
    `${conversationsBase(shopId)}/${encodeURIComponent(conversationId)}/read`,
    {},
    conversationSummarySchema,
  );
}

// ---------------------------------------------------------------- deliveries (phase 120)
const deliveriesBase = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/deliveries`;
const deliveryPath = (shopId: string, id: string) =>
  `${deliveriesBase(shopId)}/${encodeURIComponent(id)}`;

/** A page of the shop's deliveries (a rider gets only his own), or the deliveries of one order. Needs delivery.read or delivery.assign. */
export function listDeliveries(
  client: ApiClient,
  shopId: string,
  query: { status?: string; limit?: number; orderId?: string } = {},
): Promise<ListDeliveriesResponse> {
  const text =
    query.orderId !== undefined
      ? queryText([["order_id", query.orderId]])
      : queryText([
          ["status", query.status],
          ["limit", query.limit],
        ]);
  return client.get(`${deliveriesBase(shopId)}${text}`, listDeliveriesResponseSchema);
}
export function getDelivery(
  client: ApiClient,
  shopId: string,
  id: string,
): Promise<DeliveryResponse> {
  return client.get(deliveryPath(shopId, id), deliverySchema);
}
/** The history of moves (needs delivery.assign). */
export function getDeliveryHistory(
  client: ApiClient,
  shopId: string,
  id: string,
): Promise<DeliveryHistoryResponse> {
  return client.get(`${deliveryPath(shopId, id)}/history`, deliveryHistoryResponseSchema);
}
export function openDelivery(
  client: ApiClient,
  shopId: string,
  body: OpenDeliveryRequest,
): Promise<OpenDeliveryResponse> {
  return client.post(deliveriesBase(shopId), body, openDeliveryResponseSchema);
}
export function assignDelivery(
  client: ApiClient,
  shopId: string,
  id: string,
  body: AssignDeliveryRequest,
): Promise<DeliveryResponse> {
  return client.post(`${deliveryPath(shopId, id)}/assign`, body, deliverySchema);
}
/** One route per move: the body never names a status. `pick-up`, `start-transit`, `deliver`, `return` and `settle` take only the version. */
export function stepDelivery(
  client: ApiClient,
  shopId: string,
  id: string,
  step: "pick-up" | "start-transit" | "deliver" | "return" | "settle",
  body: StepDeliveryRequest,
): Promise<DeliveryResponse> {
  return client.post(`${deliveryPath(shopId, id)}/${step}`, body, deliverySchema);
}
export function failDelivery(
  client: ApiClient,
  shopId: string,
  id: string,
  body: FailDeliveryRequest,
): Promise<DeliveryResponse> {
  return client.post(`${deliveryPath(shopId, id)}/fail`, body, deliverySchema);
}
export function cancelDelivery(
  client: ApiClient,
  shopId: string,
  id: string,
  body: CancelDeliveryRequest,
): Promise<DeliveryResponse> {
  return client.post(`${deliveryPath(shopId, id)}/cancel`, body, deliverySchema);
}
export function recordDeliveryCash(
  client: ApiClient,
  shopId: string,
  id: string,
  body: RecordCashRequest,
): Promise<RecordCashResponse> {
  return client.post(`${deliveryPath(shopId, id)}/record-cash`, body, recordCashResponseSchema);
}

// ---------------------------------------------------------------- refund advice and assistant set-up (phase 126)
const recommendationsBase = (shopId: string) =>
  `/v1/shops/${encodeURIComponent(shopId)}/ai/recommendations`;
const recommendationPath = (shopId: string, id: string) =>
  `${recommendationsBase(shopId)}/${encodeURIComponent(id)}`;

/** The refund advice of the merchant assistant. Needs payments.read. Open ones by default. */
export function listRecommendations(
  client: ApiClient,
  shopId: string,
  query: { status?: string; limit?: number } = {},
) {
  return client.get(
    `${recommendationsBase(shopId)}${queryText([
      ["status", query.status],
      ["limit", query.limit],
    ])}`,
    listRecommendationsResponseSchema,
  );
}
/** Says no to a piece of advice (needs refunds.approve). The body never names a status. */
export function dismissRecommendation(
  client: ApiClient,
  shopId: string,
  id: string,
  body: { expected_version: number; reason_code?: string },
): Promise<RecommendationResponse> {
  return client.post(`${recommendationPath(shopId, id)}/dismiss`, body, recommendationSchema);
}
/** Turns a piece of advice into a refund REQUEST (needs refunds.approve). It still has to be approved on the refund routes. */
export function convertRecommendation(
  client: ApiClient,
  shopId: string,
  id: string,
  body: ConvertRecommendationRequest,
) {
  return client.post(
    `${recommendationPath(shopId, id)}/convert`,
    body,
    convertRecommendationResponseSchema,
  );
}

/** The internal notes of the merchant assistant on one conversation (phase 136). Needs conversations.read. Newest first. */
export function listAiNotes(
  client: ApiClient,
  shopId: string,
  conversationId: string,
  limit?: number,
) {
  return client.get(
    `/v1/shops/${encodeURIComponent(shopId)}/ai/notes${queryText([
      ["conversation_id", conversationId],
      ["limit", limit],
    ])}`,
    listAiNotesResponseSchema,
  );
}
/** The follow-up tasks the merchant assistant set on one conversation (phase 143). Needs conversations.read. */
export function listFollowups(
  client: ApiClient,
  shopId: string,
  conversationId: string,
  limit?: number,
) {
  return client.get(
    `/v1/shops/${encodeURIComponent(shopId)}/ai/followups${queryText([
      ["conversation_id", conversationId],
      ["limit", limit],
    ])}`,
    listFollowupsResponseSchema,
  );
}
/** Finish an open follow-up task (phase 143). Needs messages.send. No body; the answer is the task. */
export function markFollowupDone(client: ApiClient, shopId: string, taskId: string) {
  return client.post(
    `/v1/shops/${encodeURIComponent(shopId)}/ai/followups/${encodeURIComponent(taskId)}/done`,
    {},
    followupDoneResponseSchema,
  );
}
const assistantSetupBase = (shopId: string) =>
  `/v1/shops/${encodeURIComponent(shopId)}/ai/assistant-setup`;
/** The shop's assistant (or null) and the tools it may be given. Needs ai.manage. */
export function getAssistantSetup(
  client: ApiClient,
  shopId: string,
): Promise<AssistantSetupResponse> {
  return client.get(assistantSetupBase(shopId), assistantSetupSchema);
}
export function setAssistant(
  client: ApiClient,
  shopId: string,
  body: SetAssistantRequest,
): Promise<AssistantSetupResponse> {
  return client.put(`${assistantSetupBase(shopId)}/agent`, body, assistantSetupSchema);
}
export function setAssistantTool(
  client: ApiClient,
  shopId: string,
  toolKey: string,
  enabled: boolean,
  limits?: Readonly<Record<string, number>>,
): Promise<AssistantSetupResponse> {
  return client.put(
    `${assistantSetupBase(shopId)}/tools/${encodeURIComponent(toolKey)}`,
    limits ? { enabled, limits } : { enabled },
    assistantSetupSchema,
  );
}

// ---------------------------------------------------------------- refunds (phase 128)
const refundsBase = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/refunds`;
const refundPath = (shopId: string, id: string) =>
  `${refundsBase(shopId)}/${encodeURIComponent(id)}`;

/** The shop's refunds in one or more statuses (comma list), newest first. Needs payments.read. */
export function listRefunds(
  client: ApiClient,
  shopId: string,
  query: { status: string; limit?: number },
) {
  return client.get(
    `${refundsBase(shopId)}${queryText([
      ["status", query.status],
      ["limit", query.limit],
    ])}`,
    listRefundsResponseSchema,
  );
}
/** The moves below need refunds.approve. Each carries the version the person saw; the server checks it. */
export function approveRefund(
  client: ApiClient,
  shopId: string,
  id: string,
  body: { expected_version: number },
) {
  return client.post(`${refundPath(shopId, id)}/approve`, body, refundSchema);
}
export function rejectRefund(
  client: ApiClient,
  shopId: string,
  id: string,
  body: { expected_version: number; reason: string },
) {
  return client.post(`${refundPath(shopId, id)}/reject`, body, refundSchema);
}
/** The merchant says the money went back outside ChatDukan. `money_returned` can only be true. */
export function completeRefund(
  client: ApiClient,
  shopId: string,
  id: string,
  body: { expected_version: number; money_returned: true },
) {
  return client.post(`${refundPath(shopId, id)}/complete`, body, completeRefundResponseSchema);
}
export function failRefund(
  client: ApiClient,
  shopId: string,
  id: string,
  body: { expected_version: number; reason: string },
) {
  return client.post(`${refundPath(shopId, id)}/fail`, body, refundSchema);
}
