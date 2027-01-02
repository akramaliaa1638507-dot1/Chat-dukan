/**
 * THE isolation registry (phase 8, brief 3.11: "isolation tests run in EVERY phase after they exist").
 * Every table, route, file bucket, job type and admin surface must be classified here. The guard tests
 * (isolation.guard.test.ts) FAIL when a migration or route file adds something that is not listed, so a
 * later phase cannot ship a new door without saying which kind of door it is. Then the SQL suite
 * (supabase/tests/isolation_suite.sql) and the HTTP matrix (isolation.http.test.ts) test every entry.
 *
 * Adding a table: add a row to TABLES here AND to the registry block of isolation_suite.sql (a test checks
 * both lists are equal), then run the suite. Adding a route: add a row to ROUTES.
 */

export type TableKind =
  /** Public lookup data, same for everyone. */
  | "reference"
  /** One row per person, keyed by user_id. */
  | "user"
  /** The shops table itself: visible to active members only. */
  | "shop_root"
  /** Roles and their permissions: system rows for everyone, custom rows for members of that shop. */
  | "role"
  /** Rows carry shop_id; the backend sees only the shop set in the transaction (docs/01 section 13). */
  | "tenant"
  /** Platform-scope data (our team, Company AI). No shop_id, no grant to app_api or app_worker. Phases 8A, 33D, 51. */
  | "platform";

export interface TableEntry {
  name: string;
  kind: TableKind;
  /** True when the signed-in Supabase client role (authenticated) may SELECT through RLS. Never anon. */
  clientRead: boolean;
}

export const TABLES: readonly TableEntry[] = [
  { name: "public.countries", kind: "reference", clientRead: true },
  { name: "public.plans", kind: "reference", clientRead: false },
  { name: "public.shop_limit_overrides", kind: "tenant", clientRead: false },
  { name: "public.subscriptions", kind: "tenant", clientRead: false },
  { name: "public.subscription_payment_claims", kind: "tenant", clientRead: false },
  { name: "public.usage_topups", kind: "tenant", clientRead: false },
  { name: "public.usage_records", kind: "tenant", clientRead: false },
  { name: "public.usage_rollups", kind: "tenant", clientRead: false },
  { name: "public.currencies", kind: "reference", clientRead: true },
  { name: "public.languages", kind: "reference", clientRead: true },
  { name: "public.permissions", kind: "reference", clientRead: true },
  { name: "public.profiles", kind: "user", clientRead: true },
  { name: "public.shops", kind: "shop_root", clientRead: true },
  { name: "public.roles", kind: "role", clientRead: true },
  { name: "public.role_permissions", kind: "role", clientRead: true },
  { name: "public.memberships", kind: "tenant", clientRead: true },
  { name: "public.audit_logs", kind: "tenant", clientRead: false },
  { name: "public.integration_accounts", kind: "tenant", clientRead: false },
  { name: "public.whatsapp_templates", kind: "tenant", clientRead: false },
  // Phase 23-1: merchant notifications (shop scoped; the worker writes notifications, the API reads them and writes each member's own mark and preferences).
  { name: "public.notifications", kind: "tenant", clientRead: false },
  { name: "public.notification_read_marks", kind: "tenant", clientRead: false },
  { name: "public.notification_preferences", kind: "tenant", clientRead: false },
  // Phase 23-3: phone push tokens (the API writes the caller's own) and the record of what was sent (worker only).
  { name: "public.notification_endpoints", kind: "tenant", clientRead: false },
  { name: "public.notification_deliveries", kind: "tenant", clientRead: false },
  { name: "private.integration_credentials", kind: "tenant", clientRead: false },
  // Phase 8A. Shop rows are tenant data; platform rows (shop_id null) are invisible to the shop-scoped backend roles.
  { name: "public.ai_agents", kind: "tenant", clientRead: false },
  { name: "public.ai_tool_grants", kind: "tenant", clientRead: false },
  { name: "public.ai_budgets", kind: "tenant", clientRead: false },
  { name: "public.ai_kill_switches", kind: "tenant", clientRead: false },
  // Phase 24B: the AI gateway. Routes, models and prices are platform data (read only through definer functions); one run row per call of a shop.
  { name: "public.ai_providers", kind: "platform", clientRead: false },
  { name: "public.ai_models", kind: "platform", clientRead: false },
  { name: "public.ai_routes", kind: "platform", clientRead: false },
  { name: "public.ai_runs", kind: "tenant", clientRead: false },
  // Phase 33A-1: the agent runtime records (run and tool call), written by the worker only.
  { name: "public.ai_agent_runs", kind: "tenant", clientRead: false },
  { name: "public.ai_tool_calls", kind: "tenant", clientRead: false },
  // Phase 33B-1: the threads and messages of the merchant assistant (private to the person who owns a thread).
  { name: "public.ai_assistant_threads", kind: "tenant", clientRead: false },
  { name: "public.ai_assistant_messages", kind: "tenant", clientRead: false },
  // Phase 33B-3c: the memory of the merchant assistant (shop scope, written by a person with ai.manage).
  { name: "public.ai_memory_items", kind: "tenant", clientRead: false },
  { name: "public.orders", kind: "tenant", clientRead: false },
  { name: "public.order_items", kind: "tenant", clientRead: false },
  { name: "public.order_events", kind: "tenant", clientRead: false },
  // Phase 104: payments (tenant tables, backend only; the history is written by a trigger).
  // Phase 275: the CashFlow ledger (tenant tables, backend only, written by database functions).
  { name: "public.cf_api_keys", kind: "tenant", clientRead: false },
  { name: "public.cf_statement_lines", kind: "tenant", clientRead: false },
  { name: "public.cf_number_series", kind: "tenant", clientRead: false },
  { name: "public.cf_invoices", kind: "tenant", clientRead: false },
  { name: "public.cf_invoice_lines", kind: "tenant", clientRead: false },
  { name: "public.cf_accounts", kind: "tenant", clientRead: false },
  { name: "public.cf_parties", kind: "tenant", clientRead: false },
  { name: "public.cf_expenses", kind: "tenant", clientRead: false },
  { name: "public.cf_journals", kind: "tenant", clientRead: false },
  { name: "public.cf_entries", kind: "tenant", clientRead: false },
  { name: "public.payments", kind: "tenant", clientRead: false },
  { name: "public.payment_events", kind: "tenant", clientRead: false },
  // Phase 111: refunds and returns (tenant tables, backend only; the histories are written by triggers).
  { name: "public.refunds", kind: "tenant", clientRead: false },
  { name: "public.refund_events", kind: "tenant", clientRead: false },
  { name: "public.returns", kind: "tenant", clientRead: false },
  { name: "public.return_items", kind: "tenant", clientRead: false },
  { name: "public.return_events", kind: "tenant", clientRead: false },
  // Phase 116: deliveries (tenant tables, backend only; the history is written by a trigger).
  { name: "public.deliveries", kind: "tenant", clientRead: false },
  { name: "public.delivery_events", kind: "tenant", clientRead: false },
  // Phase 170: courier booking (tenant tables, backend only; the worker writes, the API reads).
  { name: "public.delivery_jobs", kind: "tenant", clientRead: false },
  { name: "public.booking_attempts", kind: "tenant", clientRead: false },
  { name: "public.tracking_events", kind: "tenant", clientRead: false },
  // Phase 177: problems of deliveries (the worker writes, the API reads).
  { name: "public.delivery_exceptions", kind: "tenant", clientRead: false },
  { name: "public.delivery_exception_advice", kind: "tenant", clientRead: false },
  // Phase 184: ids of a connected store (the worker writes, the API reads).
  { name: "public.external_refs", kind: "tenant", clientRead: false },
  { name: "public.shopify_order_exports", kind: "tenant", clientRead: false },
  { name: "public.email_addresses", kind: "tenant", clientRead: false },
  { name: "public.sms_settings", kind: "tenant", clientRead: false },
  { name: "public.sms_messages", kind: "tenant", clientRead: false },
  // Phase 33C-1: action proposals (a sensitive tool call waits here for a person with ai.approve).
  { name: "public.ai_action_proposals", kind: "tenant", clientRead: false },
  // Phase 123 (migration 51): refund recommendations of the merchant AI. Read by a person through RLS (routes: phase 124, screen: phase 126), written only by a database function; a person with refunds.approve may dismiss or convert one (migration 52).
  { name: "public.ai_recommendations", kind: "tenant", clientRead: false },
  // Phase 134 (migration 54): internal notes of the merchant AI on a conversation. Read by the backend for a person; written only by a database function in an AI run.
  { name: "public.ai_notes", kind: "tenant", clientRead: false },
  // Phase 141 (migration 57): follow-up tasks of the merchant AI on a conversation. Read by the backend for a person, finished by a person once; created only by a database function in an AI run.
  { name: "public.followup_tasks", kind: "tenant", clientRead: false },
  // Phase 25A: prompt versions (shop rows of one shop; the shared platform rows have no shop_id and no backend policy) and their evaluation runs.
  { name: "public.prompt_versions", kind: "tenant", clientRead: false },
  { name: "public.prompt_eval_runs", kind: "tenant", clientRead: false },
  // Phase 9: privacy framework. All shop scoped, API only.
  { name: "public.shop_privacy_settings", kind: "tenant", clientRead: false },
  { name: "public.consent_records", kind: "tenant", clientRead: false },
  { name: "public.data_requests", kind: "tenant", clientRead: false },
  // Phase 10: onboarding answers (shop scoped) and create-shop idempotency keys (per person).
  { name: "public.shop_onboarding", kind: "tenant", clientRead: false },
  { name: "private.request_keys", kind: "user", clientRead: false },
  // Phase 11: shop settings and languages (shop scoped, API only).
  { name: "public.shop_settings", kind: "tenant", clientRead: false },
  { name: "public.shop_languages", kind: "tenant", clientRead: false },
  // Phase 13: catalog reference data (same for everyone), the courier registry, and shop-scoped products (API only).
  { name: "public.catalog_units", kind: "reference", clientRead: true },
  { name: "public.catalog_categories", kind: "reference", clientRead: true },
  { name: "public.catalog_attribute_defs", kind: "reference", clientRead: true },
  { name: "public.couriers", kind: "reference", clientRead: true },
  // Phase 40A: logistics foundation (provider side is reference data, the rest is shop scoped, API only).
  { name: "public.courier_provider_settings", kind: "reference", clientRead: true },
  { name: "public.courier_serviceability", kind: "reference", clientRead: true },
  { name: "public.courier_rate_cards", kind: "reference", clientRead: true },
  { name: "public.shop_courier_rates", kind: "tenant", clientRead: false },
  { name: "public.shop_courier_settings", kind: "tenant", clientRead: false },
  { name: "public.shop_courier_reliability", kind: "tenant", clientRead: false },
  { name: "public.shop_delivery_policies", kind: "tenant", clientRead: false },
  { name: "public.delivery_quotes", kind: "tenant", clientRead: false },
  { name: "public.courier_selections", kind: "tenant", clientRead: false },
  // Phase 14: import history and batch idempotency (shop scoped, API only).
  { name: "public.catalog_import_batches", kind: "tenant", clientRead: false },
  // Phase 15: stock levels, reservations and the append only movement ledger (shop scoped, API and worker only).
  { name: "public.inventory_levels", kind: "tenant", clientRead: false },
  { name: "public.stock_reservations", kind: "tenant", clientRead: false },
  { name: "public.inventory_movements", kind: "tenant", clientRead: false },
  { name: "public.customers", kind: "tenant", clientRead: false },
  { name: "public.customer_addresses", kind: "tenant", clientRead: false },
  { name: "public.channel_identities", kind: "tenant", clientRead: false },
  { name: "public.conversations", kind: "tenant", clientRead: false },
  { name: "public.message_media", kind: "tenant", clientRead: false },
  { name: "public.messages", kind: "tenant", clientRead: false },
  { name: "public.products", kind: "tenant", clientRead: false },
  { name: "public.product_variants", kind: "tenant", clientRead: false },
  { name: "public.product_aliases", kind: "tenant", clientRead: false },
  // Phase 17: the webhook inbox. Rows of resolved events carry a shop; unresolved ones have none and are invisible to the backend roles.
  { name: "private.webhook_events", kind: "tenant", clientRead: false },
  // Phase 18: the transactional outbox. Rows carry a shop; the backend roles read only the shop of their transaction and every change goes through functions.
  { name: "private.outbox_events", kind: "tenant", clientRead: false },
  // Our staff. Closed to every backend role; the admin panel (phases 51, 52) gets its own role.
  { name: "private.admin_users", kind: "platform", clientRead: false },
  { name: "private.ai_fx_rates", kind: "platform", clientRead: false },
  // Phase 146 (old 54): feature flags. Closed to every role; the backend and the worker read all rows through one definer function; nobody writes until phase 148.
  { name: "public.feature_flags", kind: "platform", clientRead: false },
  // Phase 148: the append-only log of flag changes. Closed to every role; written only by the two admin write functions of migration 60.
  { name: "public.feature_flag_changes", kind: "platform", clientRead: false },
  { name: "public.billing_admin_changes", kind: "platform", clientRead: false },
  { name: "public.ai_admin_changes", kind: "platform", clientRead: false },
  { name: "public.ai_staff_holds", kind: "platform", clientRead: false },
  { name: "public.shop_suspensions", kind: "platform", clientRead: false },
  { name: "public.shop_suspension_changes", kind: "platform", clientRead: false },
  { name: "public.dead_letter_retries", kind: "platform", clientRead: false },
  { name: "public.support_access_grants", kind: "platform", clientRead: false },
  { name: "public.support_access_log", kind: "platform", clientRead: false },
  { name: "public.billing_plan_prices", kind: "platform", clientRead: false },
  { name: "public.billing_events", kind: "platform", clientRead: false },
  { name: "public.topup_packs", kind: "platform", clientRead: false },
  // Phase 159: account deletion requests (the person, the 14 day wait, the choices per shop). Closed to every role; only the four definer functions of migration 61 touch it.
  // Phase 255: when each health alert was last emailed. Closed to every role; worker-only functions of migration 103.
  { name: "private.health_alert_sends", kind: "platform", clientRead: false },
  { name: "private.account_deletion_requests", kind: "platform", clientRead: false },
  // Phase 89 (old 33D-1): hand-entered platform costs and the stored Company AI reports. Closed to every backend role; the report job writes through three worker-only functions.
  { name: "public.platform_cost_entries", kind: "platform", clientRead: false },
  { name: "public.platform_reports", kind: "platform", clientRead: false },
  // Phase 92 (old 33D part 4a): the AI calls of the platform Company AI (no shop). Closed to every backend role; written by one worker-only function.
  { name: "public.platform_ai_runs", kind: "platform", clientRead: false },
];

export type RouteScope =
  /** No sign-in needed. Must return nothing that depends on a shop or a person. */
  | "public"
  /**
   * No sign-in needed, and the answer IS one shop's data, chosen by a slug in the URL (never a shop id). Only for a shop that is
   * active AND whose owner turned its public page on. Needs: a definer lookup, an allow list answer, one identical 404 for
   * "unknown, off, suspended, malformed", and a per-IP limit. Phase 16 (public catalog link page).
   */
  | "public_shop"
  /**
   * No sign-in, a VISITOR of a merchant's website (phase 21, website chat). The shop is chosen by the slug in the URL (never a shop id) and
   * only an active shop with its widget turned on answers; an unknown, off, suspended or malformed slug gives one identical 404. The
   * visitor proves themselves with a signed token bound to that shop (sessions are issued by `POST /:slug/session`), and sees only their
   * own conversation. Needs: a definer lookup, allow list answers, per-IP limits, and a per-shop cap on messages. The HTTP matrix of
   * `public_shop` does not apply (its answers are the catalog); `routes/public-web-chat.test.ts` is the matrix of this scope.
   */
  | "public_chat"
  /**
   * No sign-in. A PROVIDER (WhatsApp, a payment gateway, a courier) calls it and proves itself with a signature over the RAW body
   * (or a verification challenge on GET). The shop is never named by the URL: it is found from the provider's own account id after
   * the signature checked out. Needs: raw body parser, constant-time signature check, replay window, durable accept before the 200,
   * idempotency, and its own limits (never the global per-IP limit). Phase 17.
   */
  | "provider"
  /** Needs a sign-in; data belongs to the caller only. */
  | "user"
  /** The public CashFlow API (phase 282): no sign-in, the API key names the shop. */
  | "api_key"
  /** Under /v1/shops/:shopId: membership and permission checked by requireShop, then shop-scoped. */
  | "shop";

export interface RouteEntry {
  file: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** The path as written in the route file, relative to its mount. */
  path: string;
  /** Where the router is mounted (app.ts), for the HTTP matrix. */
  mount: string;
  scope: RouteScope;
  /** For scope "shop": the permission requireShop demands. */
  permission?: string;
}

export const ROUTES: readonly RouteEntry[] = [
  { file: "health.ts", method: "GET", path: "/health", mount: "", scope: "public" },
  { file: "config.ts", method: "GET", path: "/countries", mount: "/v1/config", scope: "public" },
  { file: "public-catalog.ts", method: "GET", path: "/:slug", mount: "/v1/public/catalog", scope: "public_shop" },
  { file: "public-web-chat.ts", method: "GET", path: "/:slug/config", mount: "/v1/public/chat", scope: "public_chat" },
  { file: "public-web-chat.ts", method: "POST", path: "/:slug/session", mount: "/v1/public/chat", scope: "public_chat" },
  { file: "public-web-chat.ts", method: "POST", path: "/:slug/messages", mount: "/v1/public/chat", scope: "public_chat" },
  { file: "public-web-chat.ts", method: "GET", path: "/:slug/messages", mount: "/v1/public/chat", scope: "public_chat" },
  { file: "webhooks.ts", method: "POST", path: "/billing/:provider", mount: "/webhooks", scope: "provider" },
  { file: "webhooks.ts", method: "POST", path: "/:provider", mount: "/webhooks", scope: "provider" },
  { file: "webhooks.ts", method: "GET", path: "/:provider", mount: "/webhooks", scope: "provider" },
  { file: "me.ts", method: "GET", path: "/me", mount: "/v1", scope: "user" },
  { file: "me.ts", method: "GET", path: "/me/security", mount: "/v1", scope: "user" },
  { file: "me.ts", method: "GET", path: "/me/shops", mount: "/v1", scope: "user" },
  { file: "catalog.ts", method: "GET", path: "/units", mount: "/v1/catalog", scope: "user" },
  { file: "catalog.ts", method: "GET", path: "/categories", mount: "/v1/catalog", scope: "user" },
  { file: "catalog.ts", method: "GET", path: "/categories/:categoryKey", mount: "/v1/catalog", scope: "user" },
  { file: "shops.ts", method: "POST", path: "/", mount: "/v1/shops", scope: "user" },
  { file: "shops.ts", method: "GET", path: "/:shopId", mount: "/v1/shops", scope: "shop", permission: "shop.read" },
  { file: "audit.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/audit", scope: "shop", permission: "audit.read" },
  { file: "settings.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/settings", scope: "shop", permission: "shop.read" },
  { file: "settings.ts", method: "PATCH", path: "/", mount: "/v1/shops/:shopId/settings", scope: "shop", permission: "settings.write" },
  { file: "onboarding.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/onboarding", scope: "shop", permission: "settings.write" },
  { file: "onboarding.ts", method: "PUT", path: "/steps/:step", mount: "/v1/shops/:shopId/onboarding", scope: "shop", permission: "settings.write" },
  { file: "onboarding.ts", method: "POST", path: "/complete", mount: "/v1/shops/:shopId/onboarding", scope: "shop", permission: "settings.write" },
  { file: "privacy.ts", method: "GET", path: "/settings", mount: "/v1/shops/:shopId/privacy", scope: "shop", permission: "privacy.manage" },
  { file: "privacy.ts", method: "PUT", path: "/settings", mount: "/v1/shops/:shopId/privacy", scope: "shop", permission: "privacy.manage" },
  { file: "privacy.ts", method: "GET", path: "/consents", mount: "/v1/shops/:shopId/privacy", scope: "shop", permission: "privacy.manage" },
  { file: "privacy.ts", method: "POST", path: "/consents", mount: "/v1/shops/:shopId/privacy", scope: "shop", permission: "privacy.manage" },
  { file: "privacy.ts", method: "GET", path: "/requests", mount: "/v1/shops/:shopId/privacy", scope: "shop", permission: "privacy.manage" },
  { file: "privacy.ts", method: "GET", path: "/requests/:requestId", mount: "/v1/shops/:shopId/privacy", scope: "shop", permission: "privacy.manage" },
  { file: "privacy.ts", method: "POST", path: "/export", mount: "/v1/shops/:shopId/privacy", scope: "shop", permission: "privacy.manage" },
  { file: "privacy.ts", method: "POST", path: "/delete-customer", mount: "/v1/shops/:shopId/privacy", scope: "shop", permission: "privacy.manage" },
  { file: "products.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/products", scope: "shop", permission: "catalog.read" },
  { file: "products.ts", method: "POST", path: "/", mount: "/v1/shops/:shopId/products", scope: "shop", permission: "catalog.write" },
  { file: "products.ts", method: "POST", path: "/import", mount: "/v1/shops/:shopId/products", scope: "shop", permission: "catalog.write" },
  { file: "products.ts", method: "GET", path: "/:productId", mount: "/v1/shops/:shopId/products", scope: "shop", permission: "catalog.read" },
  { file: "products.ts", method: "PATCH", path: "/:productId", mount: "/v1/shops/:shopId/products", scope: "shop", permission: "catalog.write" },
  { file: "products.ts", method: "POST", path: "/:productId/variants", mount: "/v1/shops/:shopId/products", scope: "shop", permission: "catalog.write" },
  { file: "products.ts", method: "PATCH", path: "/:productId/variants/:variantId", mount: "/v1/shops/:shopId/products", scope: "shop", permission: "catalog.write" },
  { file: "catalog-page.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/catalog-page", scope: "shop", permission: "catalog.read" },
  { file: "catalog-page.ts", method: "PUT", path: "/", mount: "/v1/shops/:shopId/catalog-page", scope: "shop", permission: "catalog.write" },
  { file: "web-chat.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/web-chat", scope: "shop", permission: "integrations.manage" },
  { file: "web-chat.ts", method: "PUT", path: "/", mount: "/v1/shops/:shopId/web-chat", scope: "shop", permission: "integrations.manage" },
  { file: "whatsapp-templates.ts", method: "GET", path: "/templates", mount: "/v1/shops/:shopId/whatsapp", scope: "shop", permission: "integrations.manage" },
  { file: "whatsapp-templates.ts", method: "GET", path: "/templates/approved", mount: "/v1/shops/:shopId/whatsapp", scope: "shop", permission: "messages.send" },
  { file: "whatsapp-templates.ts", method: "POST", path: "/templates", mount: "/v1/shops/:shopId/whatsapp", scope: "shop", permission: "integrations.manage" },
  { file: "whatsapp-templates.ts", method: "POST", path: "/templates/sync", mount: "/v1/shops/:shopId/whatsapp", scope: "shop", permission: "integrations.manage" },
  { file: "whatsapp-templates.ts", method: "POST", path: "/conversations/:conversationId/template", mount: "/v1/shops/:shopId/whatsapp", scope: "shop", permission: "messages.send" },
  { file: "notifications.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/notifications", scope: "shop", permission: "conversations.read" },
  { file: "notifications.ts", method: "POST", path: "/read", mount: "/v1/shops/:shopId/notifications", scope: "shop", permission: "conversations.read" },
  { file: "notifications.ts", method: "GET", path: "/preferences", mount: "/v1/shops/:shopId/notifications", scope: "shop", permission: "shop.read" },
  { file: "notifications.ts", method: "PUT", path: "/preferences", mount: "/v1/shops/:shopId/notifications", scope: "shop", permission: "shop.read" },
  { file: "notifications.ts", method: "PUT", path: "/push-token", mount: "/v1/shops/:shopId/notifications", scope: "shop", permission: "shop.read" },
  { file: "notifications.ts", method: "POST", path: "/push-token/remove", mount: "/v1/shops/:shopId/notifications", scope: "shop", permission: "shop.read" },
  // Phase 25C: prompts of a shop (ai.manage drafts and evaluation, ai.approve approves, activates and retires).
  { file: "ai-prompts.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/ai/prompts", scope: "shop", permission: "ai.manage" },
  { file: "ai-prompts.ts", method: "GET", path: "/:id", mount: "/v1/shops/:shopId/ai/prompts", scope: "shop", permission: "ai.manage" },
  { file: "ai-prompts.ts", method: "POST", path: "/", mount: "/v1/shops/:shopId/ai/prompts", scope: "shop", permission: "ai.manage" },
  { file: "ai-prompts.ts", method: "PUT", path: "/:id", mount: "/v1/shops/:shopId/ai/prompts", scope: "shop", permission: "ai.manage" },
  { file: "ai-prompts.ts", method: "POST", path: "/:id/submit", mount: "/v1/shops/:shopId/ai/prompts", scope: "shop", permission: "ai.manage" },
  { file: "ai-prompts.ts", method: "POST", path: "/:id/revise", mount: "/v1/shops/:shopId/ai/prompts", scope: "shop", permission: "ai.manage" },
  { file: "ai-prompts.ts", method: "POST", path: "/:id/approve", mount: "/v1/shops/:shopId/ai/prompts", scope: "shop", permission: "ai.approve" },
  { file: "ai-prompts.ts", method: "POST", path: "/:id/activate", mount: "/v1/shops/:shopId/ai/prompts", scope: "shop", permission: "ai.approve" },
  { file: "ai-prompts.ts", method: "POST", path: "/:id/retire", mount: "/v1/shops/:shopId/ai/prompts", scope: "shop", permission: "ai.approve" },
  // Phase 33B-2: the private assistant threads of a member (ai.use). A thread is the person's own; another member gets 404.
  { file: "ai-assistant.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/ai/assistant", scope: "shop", permission: "ai.use" },
  { file: "ai-assistant.ts", method: "POST", path: "/", mount: "/v1/shops/:shopId/ai/assistant", scope: "shop", permission: "ai.use" },
  { file: "ai-assistant.ts", method: "GET", path: "/:threadId", mount: "/v1/shops/:shopId/ai/assistant", scope: "shop", permission: "ai.use" },
  { file: "ai-assistant.ts", method: "PATCH", path: "/:threadId", mount: "/v1/shops/:shopId/ai/assistant", scope: "shop", permission: "ai.use" },
  { file: "ai-assistant.ts", method: "DELETE", path: "/:threadId", mount: "/v1/shops/:shopId/ai/assistant", scope: "shop", permission: "ai.use" },
  { file: "ai-assistant.ts", method: "GET", path: "/:threadId/messages", mount: "/v1/shops/:shopId/ai/assistant", scope: "shop", permission: "ai.use" },
  { file: "ai-assistant.ts", method: "POST", path: "/:threadId/messages", mount: "/v1/shops/:shopId/ai/assistant", scope: "shop", permission: "ai.use" },
  // Phase 33B-3c: the assistant memory (read ai.use, write ai.manage). An item of another shop is a plain 404.
  { file: "ai-memory.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/ai/memory", scope: "shop", permission: "ai.use" },
  { file: "ai-memory.ts", method: "POST", path: "/", mount: "/v1/shops/:shopId/ai/memory", scope: "shop", permission: "ai.manage" },
  { file: "ai-memory.ts", method: "PATCH", path: "/:itemId", mount: "/v1/shops/:shopId/ai/memory", scope: "shop", permission: "ai.manage" },
  { file: "ai-memory.ts", method: "DELETE", path: "/:itemId", mount: "/v1/shops/:shopId/ai/memory", scope: "shop", permission: "ai.manage" },
  // Phase 33C-3a: action proposals. Reading needs ai.use, a decision needs ai.approve (and, to approve, the permission of the tool itself).
  { file: "ai-proposals.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/ai/proposals", scope: "shop", permission: "ai.use" },
  { file: "ai-proposals.ts", method: "GET", path: "/:proposalId", mount: "/v1/shops/:shopId/ai/proposals", scope: "shop", permission: "ai.use" },
  { file: "ai-proposals.ts", method: "POST", path: "/:proposalId/approve", mount: "/v1/shops/:shopId/ai/proposals", scope: "shop", permission: "ai.approve" },
  { file: "ai-proposals.ts", method: "POST", path: "/:proposalId/reject", mount: "/v1/shops/:shopId/ai/proposals", scope: "shop", permission: "ai.approve" },
  { file: "ai-proposals.ts", method: "POST", path: "/:proposalId/cancel", mount: "/v1/shops/:shopId/ai/proposals", scope: "shop", permission: "ai.approve" },
  { file: "ai-logistics.ts", method: "GET", path: "/agent", mount: "/v1/shops/:shopId/ai/logistics", scope: "shop", permission: "ai.manage" },
  { file: "ai-logistics.ts", method: "PUT", path: "/agent", mount: "/v1/shops/:shopId/ai/logistics", scope: "shop", permission: "ai.manage" },
  { file: "ai-logistics.ts", method: "POST", path: "/exceptions/:exceptionId/advice", mount: "/v1/shops/:shopId/ai/logistics", scope: "shop", permission: "delivery.assign" },
  { file: "ai-logistics.ts", method: "GET", path: "/exceptions/:exceptionId/advice", mount: "/v1/shops/:shopId/ai/logistics", scope: "shop", permission: "delivery.assign" },
  { file: "ai-customer-chat.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/ai/customer-chat", scope: "shop", permission: "ai.manage" },
  { file: "ai-customer-chat.ts", method: "PUT", path: "/", mount: "/v1/shops/:shopId/ai/customer-chat", scope: "shop", permission: "ai.manage" },
  { file: "ai-assistant-setup.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/ai/assistant-setup", scope: "shop", permission: "ai.manage" },
  { file: "ai-assistant-setup.ts", method: "PUT", path: "/agent", mount: "/v1/shops/:shopId/ai/assistant-setup", scope: "shop", permission: "ai.manage" },
  { file: "ai-assistant-setup.ts", method: "PUT", path: "/tools/:toolKey", mount: "/v1/shops/:shopId/ai/assistant-setup", scope: "shop", permission: "ai.manage" },
  { file: "ai-followups.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/ai/followups", scope: "shop", permission: "conversations.read" },
  { file: "ai-followups.ts", method: "POST", path: "/:taskId/done", mount: "/v1/shops/:shopId/ai/followups", scope: "shop", permission: "messages.send" },
  { file: "ai-notes.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/ai/notes", scope: "shop", permission: "conversations.read" },
  { file: "ai-recommendations.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/ai/recommendations", scope: "shop", permission: "payments.read" },
  { file: "ai-recommendations.ts", method: "GET", path: "/:recommendationId", mount: "/v1/shops/:shopId/ai/recommendations", scope: "shop", permission: "payments.read" },
  { file: "ai-recommendations.ts", method: "POST", path: "/:recommendationId/dismiss", mount: "/v1/shops/:shopId/ai/recommendations", scope: "shop", permission: "refunds.approve" },
  { file: "ai-recommendations.ts", method: "POST", path: "/:recommendationId/convert", mount: "/v1/shops/:shopId/ai/recommendations", scope: "shop", permission: "refunds.approve" },
  // Phase 125: the routes of orders, payments, refunds, returns (phases 99 to 114) and of the company AI admin (phase 97) were never listed; the route guard needs every declared route here.
  { file: "orders.ts", method: "POST", path: "/", mount: "/v1/shops/:shopId/orders", scope: "shop", permission: "orders.create" },
  { file: "orders.ts", method: "GET", path: "/summary/today", mount: "/v1/shops/:shopId/orders", scope: "shop", permission: "orders.read" },
  { file: "orders.ts", method: "GET", path: "/:orderId", mount: "/v1/shops/:shopId/orders", scope: "shop", permission: "orders.read" },
  { file: "orders.ts", method: "POST", path: "/:orderId/submit", mount: "/v1/shops/:shopId/orders", scope: "shop", permission: "orders.create" },
  { file: "orders.ts", method: "POST", path: "/:orderId/approve", mount: "/v1/shops/:shopId/orders", scope: "shop", permission: "orders.approve" },
  { file: "orders.ts", method: "POST", path: "/:orderId/cancel", mount: "/v1/shops/:shopId/orders", scope: "shop", permission: "orders.cancel" },
  { file: "payments.ts", method: "POST", path: "/", mount: "/v1/shops/:shopId/payments", scope: "shop", permission: "payments.review" },
  { file: "payments.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/payments", scope: "shop", permission: "payments.read" },
  { file: "payments.ts", method: "GET", path: "/:paymentId", mount: "/v1/shops/:shopId/payments", scope: "shop", permission: "payments.read" },
  { file: "payments.ts", method: "POST", path: "/:paymentId/review", mount: "/v1/shops/:shopId/payments", scope: "shop", permission: "payments.review" },
  { file: "payments.ts", method: "POST", path: "/:paymentId/cancel", mount: "/v1/shops/:shopId/payments", scope: "shop", permission: "payments.review" },
  { file: "payments.ts", method: "POST", path: "/:paymentId/link", mount: "/v1/shops/:shopId/payments", scope: "shop", permission: "payments.review" },
  { file: "cashflow.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/cashflow", scope: "shop", permission: "cashflow.read" },
  { file: "cashflow.ts", method: "GET", path: "/accounts", mount: "/v1/shops/:shopId/cashflow", scope: "shop", permission: "cashflow.read" },
  { file: "cashflow.ts", method: "POST", path: "/accounts", mount: "/v1/shops/:shopId/cashflow", scope: "shop", permission: "cashflow.write" },
  { file: "cashflow.ts", method: "GET", path: "/expenses", mount: "/v1/shops/:shopId/cashflow", scope: "shop", permission: "cashflow.read" },
  { file: "cashflow.ts", method: "POST", path: "/expenses", mount: "/v1/shops/:shopId/cashflow", scope: "shop", permission: "cashflow.write" },
  { file: "cashflow.ts", method: "POST", path: "/expenses/:expenseId/pay", mount: "/v1/shops/:shopId/cashflow", scope: "shop", permission: "cashflow.write" },
  { file: "cashflow.ts", method: "POST", path: "/expenses/:expenseId/cancel", mount: "/v1/shops/:shopId/cashflow", scope: "shop", permission: "cashflow.approve" },
  { file: "cashflow.ts", method: "GET", path: "/invoices", mount: "/v1/shops/:shopId/cashflow", scope: "shop", permission: "cashflow.read" },
  { file: "cashflow.ts", method: "POST", path: "/invoices", mount: "/v1/shops/:shopId/cashflow", scope: "shop", permission: "cashflow.write" },
  { file: "cashflow.ts", method: "POST", path: "/invoices/:invoiceId/pay", mount: "/v1/shops/:shopId/cashflow", scope: "shop", permission: "cashflow.write" },
  { file: "cashflow.ts", method: "POST", path: "/invoices/:invoiceId/cancel", mount: "/v1/shops/:shopId/cashflow", scope: "shop", permission: "cashflow.approve" },
  { file: "cashflow.ts", method: "GET", path: "/accounts/:accountId/statement", mount: "/v1/shops/:shopId/cashflow", scope: "shop", permission: "cashflow.read" },
  { file: "cashflow.ts", method: "POST", path: "/accounts/:accountId/statement", mount: "/v1/shops/:shopId/cashflow", scope: "shop", permission: "cashflow.write" },
  { file: "cashflow.ts", method: "POST", path: "/statement-lines/:lineId/match", mount: "/v1/shops/:shopId/cashflow", scope: "shop", permission: "cashflow.write" },
  { file: "public-cashflow.ts", method: "GET", path: "/balances", mount: "/v1/public/cashflow", scope: "api_key" },
  { file: "public-cashflow.ts", method: "GET", path: "/transactions", mount: "/v1/public/cashflow", scope: "api_key" },
  { file: "public-cashflow.ts", method: "POST", path: "/expenses", mount: "/v1/public/cashflow", scope: "api_key" },
  { file: "cashflow.ts", method: "GET", path: "/api-keys", mount: "/v1/shops/:shopId/cashflow", scope: "shop", permission: "cashflow.approve" },
  { file: "cashflow.ts", method: "POST", path: "/api-keys", mount: "/v1/shops/:shopId/cashflow", scope: "shop", permission: "cashflow.approve" },
  { file: "cashflow.ts", method: "POST", path: "/api-keys/:keyId/revoke", mount: "/v1/shops/:shopId/cashflow", scope: "shop", permission: "cashflow.approve" },
  { file: "cashflow.ts", method: "POST", path: "/start-only", mount: "/v1/shops/:shopId/cashflow", scope: "shop", permission: "billing.manage" },
  { file: "refunds.ts", method: "POST", path: "/", mount: "/v1/shops/:shopId/refunds", scope: "shop", permission: "refunds.approve" },
  { file: "refunds.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/refunds", scope: "shop", permission: "payments.read" },
  { file: "refunds.ts", method: "GET", path: "/:refundId", mount: "/v1/shops/:shopId/refunds", scope: "shop", permission: "payments.read" },
  { file: "refunds.ts", method: "POST", path: "/:refundId/approve", mount: "/v1/shops/:shopId/refunds", scope: "shop", permission: "refunds.approve" },
  { file: "refunds.ts", method: "POST", path: "/:refundId/reject", mount: "/v1/shops/:shopId/refunds", scope: "shop", permission: "refunds.approve" },
  { file: "refunds.ts", method: "POST", path: "/:refundId/complete", mount: "/v1/shops/:shopId/refunds", scope: "shop", permission: "refunds.approve" },
  { file: "refunds.ts", method: "POST", path: "/:refundId/fail", mount: "/v1/shops/:shopId/refunds", scope: "shop", permission: "refunds.approve" },
  { file: "returns.ts", method: "POST", path: "/", mount: "/v1/shops/:shopId/returns", scope: "shop", permission: "refunds.approve" },
  { file: "returns.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/returns", scope: "shop", permission: "orders.read" },
  { file: "returns.ts", method: "GET", path: "/:returnId", mount: "/v1/shops/:shopId/returns", scope: "shop", permission: "orders.read" },
  { file: "returns.ts", method: "POST", path: "/:returnId/approve", mount: "/v1/shops/:shopId/returns", scope: "shop", permission: "refunds.approve" },
  { file: "returns.ts", method: "POST", path: "/:returnId/reject", mount: "/v1/shops/:shopId/returns", scope: "shop", permission: "refunds.approve" },
  { file: "returns.ts", method: "POST", path: "/:returnId/receive", mount: "/v1/shops/:shopId/returns", scope: "shop", permission: "refunds.approve" },
  { file: "returns.ts", method: "POST", path: "/:returnId/close", mount: "/v1/shops/:shopId/returns", scope: "shop", permission: "refunds.approve" },
  { file: "account-deletion.ts", method: "GET", path: "/", mount: "/v1/me/delete", scope: "user" },
  { file: "account-deletion.ts", method: "GET", path: "/shops", mount: "/v1/me/delete", scope: "user" },
  { file: "account-deletion.ts", method: "POST", path: "/", mount: "/v1/me/delete", scope: "user" },
  { file: "account-deletion.ts", method: "POST", path: "/cancel", mount: "/v1/me/delete", scope: "user" },
  { file: "admin-company-ai.ts", method: "GET", path: "/me", mount: "/v1/admin/company-ai", scope: "user" },
  { file: "admin-company-ai.ts", method: "GET", path: "/reports", mount: "/v1/admin/company-ai", scope: "user" },
  { file: "admin-company-ai.ts", method: "GET", path: "/reports/:id", mount: "/v1/admin/company-ai", scope: "user" },
  { file: "admin-company-ai.ts", method: "GET", path: "/costs", mount: "/v1/admin/company-ai", scope: "user" },
  { file: "admin-company-ai.ts", method: "POST", path: "/costs", mount: "/v1/admin/company-ai", scope: "user" },
  { file: "admin-company-ai.ts", method: "POST", path: "/costs/:id/correct", mount: "/v1/admin/company-ai", scope: "user" },
  { file: "admin-feature-flags.ts", method: "GET", path: "/", mount: "/v1/admin/feature-flags", scope: "user" },
  { file: "admin-feature-flags.ts", method: "GET", path: "/changes", mount: "/v1/admin/feature-flags", scope: "user" },
  { file: "admin-feature-flags.ts", method: "POST", path: "/set", mount: "/v1/admin/feature-flags", scope: "user" },
  { file: "admin-feature-flags.ts", method: "POST", path: "/clear", mount: "/v1/admin/feature-flags", scope: "user" },
  // Phase 33-1: AI limits of a shop (budgets, the shop kill switch, usage), all ai.manage.
  { file: "ai-limits.ts", method: "GET", path: "/usage", mount: "/v1/shops/:shopId/ai/limits", scope: "shop", permission: "ai.manage" },
  { file: "ai-limits.ts", method: "GET", path: "/budgets", mount: "/v1/shops/:shopId/ai/limits", scope: "shop", permission: "ai.manage" },
  { file: "ai-limits.ts", method: "PUT", path: "/budgets", mount: "/v1/shops/:shopId/ai/limits", scope: "shop", permission: "ai.manage" },
  { file: "ai-limits.ts", method: "GET", path: "/kill-switches", mount: "/v1/shops/:shopId/ai/limits", scope: "shop", permission: "ai.manage" },
  { file: "ai-limits.ts", method: "PUT", path: "/kill-switches", mount: "/v1/shops/:shopId/ai/limits", scope: "shop", permission: "ai.manage" },
  { file: "whatsapp-connection.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/whatsapp", scope: "shop", permission: "integrations.manage" },
  { file: "whatsapp-connection.ts", method: "POST", path: "/connect", mount: "/v1/shops/:shopId/whatsapp", scope: "shop", permission: "integrations.manage" },
  { file: "meta-chat.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/meta-chat", scope: "shop", permission: "integrations.manage" },
  { file: "meta-chat.ts", method: "POST", path: "/connect", mount: "/v1/shops/:shopId/meta-chat", scope: "shop", permission: "integrations.manage" },
  { file: "meta-chat.ts", method: "POST", path: "/disconnect", mount: "/v1/shops/:shopId/meta-chat", scope: "shop", permission: "integrations.manage" },
  { file: "telegram-connection.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/telegram", scope: "shop", permission: "integrations.manage" },
  { file: "telegram-connection.ts", method: "POST", path: "/connect", mount: "/v1/shops/:shopId/telegram", scope: "shop", permission: "integrations.manage" },
  { file: "telegram-connection.ts", method: "POST", path: "/disconnect", mount: "/v1/shops/:shopId/telegram", scope: "shop", permission: "integrations.manage" },
  { file: "shopify-connection.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/shopify", scope: "shop", permission: "integrations.manage" },
  { file: "shopify-connection.ts", method: "GET", path: "/orders", mount: "/v1/shops/:shopId/shopify", scope: "shop", permission: "integrations.manage" },
  { file: "shopify-connection.ts", method: "POST", path: "/start", mount: "/v1/shops/:shopId/shopify", scope: "shop", permission: "integrations.manage" },
  { file: "shopify-connection.ts", method: "POST", path: "/complete", mount: "/v1/shops/:shopId/shopify", scope: "shop", permission: "integrations.manage" },
  { file: "shopify-connection.ts", method: "POST", path: "/disconnect", mount: "/v1/shops/:shopId/shopify", scope: "shop", permission: "integrations.manage" },
  { file: "google-sheets-connection.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/google-sheets", scope: "shop", permission: "integrations.manage" },
  { file: "google-sheets-connection.ts", method: "POST", path: "/start", mount: "/v1/shops/:shopId/google-sheets", scope: "shop", permission: "integrations.manage" },
  { file: "google-sheets-connection.ts", method: "POST", path: "/complete", mount: "/v1/shops/:shopId/google-sheets", scope: "shop", permission: "integrations.manage" },
  { file: "sms.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/sms", scope: "shop", permission: "integrations.manage" },
  { file: "sms.ts", method: "POST", path: "/", mount: "/v1/shops/:shopId/sms", scope: "shop", permission: "integrations.manage" },
  { file: "sms.ts", method: "GET", path: "/", mount: "/v1/admin/sms", scope: "user" },
  { file: "sms.ts", method: "POST", path: "/", mount: "/v1/admin/sms", scope: "user" },
  { file: "billing.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/billing", scope: "shop", permission: "billing.read" },
  { file: "billing.ts", method: "GET", path: "/manual", mount: "/v1/shops/:shopId/billing", scope: "shop", permission: "billing.manage" },
  { file: "billing.ts", method: "POST", path: "/manual", mount: "/v1/shops/:shopId/billing", scope: "shop", permission: "billing.manage" },
  { file: "support-access.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/support-access", scope: "shop", permission: "privacy.manage" },
  { file: "support-access.ts", method: "PUT", path: "/", mount: "/v1/shops/:shopId/support-access", scope: "shop", permission: "privacy.manage" },
  { file: "admin-support.ts", method: "POST", path: "/view", mount: "/v1/admin/support", scope: "user" },
  { file: "client-errors.ts", method: "POST", path: "/report", mount: "/v1/client-errors", scope: "user" },
  { file: "admin-ai-setup.ts", method: "GET", path: "/agent", mount: "/v1/admin/ai-setup", scope: "user" },
  { file: "admin-ai-setup.ts", method: "POST", path: "/agent", mount: "/v1/admin/ai-setup", scope: "user" },
  { file: "admin-ai-setup.ts", method: "GET", path: "/rates", mount: "/v1/admin/ai-setup", scope: "user" },
  { file: "admin-ai-setup.ts", method: "POST", path: "/rates", mount: "/v1/admin/ai-setup", scope: "user" },
  { file: "admin-ai-setup.ts", method: "GET", path: "/models", mount: "/v1/admin/ai-setup", scope: "user" },
  { file: "admin-ai-setup.ts", method: "POST", path: "/models", mount: "/v1/admin/ai-setup", scope: "user" },
  { file: "admin-ai-setup.ts", method: "POST", path: "/routes", mount: "/v1/admin/ai-setup", scope: "user" },
  { file: "admin-ai-setup.ts", method: "GET", path: "/prompts", mount: "/v1/admin/ai-setup", scope: "user" },
  { file: "admin-ai-setup.ts", method: "POST", path: "/prompts", mount: "/v1/admin/ai-setup", scope: "user" },
  { file: "admin-ai-setup.ts", method: "GET", path: "/prompts/:id", mount: "/v1/admin/ai-setup", scope: "user" },
  { file: "admin-ai-setup.ts", method: "POST", path: "/prompts/:id/change", mount: "/v1/admin/ai-setup", scope: "user" },
  { file: "admin-health.ts", method: "GET", path: "/checks", mount: "/v1/admin/health", scope: "user" },
  { file: "admin-jobs.ts", method: "GET", path: "/dead", mount: "/v1/admin/jobs", scope: "user" },
  { file: "admin-jobs.ts", method: "POST", path: "/retry", mount: "/v1/admin/jobs", scope: "user" },
  { file: "admin-shops.ts", method: "GET", path: "/state", mount: "/v1/admin/shops", scope: "user" },
  { file: "admin-shops.ts", method: "POST", path: "/state", mount: "/v1/admin/shops", scope: "user" },
  { file: "admin-ai.ts", method: "GET", path: "/usage", mount: "/v1/admin/ai", scope: "user" },
  { file: "admin-ai.ts", method: "GET", path: "/runs", mount: "/v1/admin/ai", scope: "user" },
  { file: "admin-ai.ts", method: "GET", path: "/switches", mount: "/v1/admin/ai", scope: "user" },
  { file: "admin-ai.ts", method: "POST", path: "/switches", mount: "/v1/admin/ai", scope: "user" },
  { file: "admin-ai.ts", method: "GET", path: "/shop", mount: "/v1/admin/ai", scope: "user" },
  { file: "admin-ai.ts", method: "POST", path: "/hold", mount: "/v1/admin/ai", scope: "user" },
  { file: "admin-ai.ts", method: "POST", path: "/budget", mount: "/v1/admin/ai", scope: "user" },
  { file: "admin-ai.ts", method: "GET", path: "/company-budget", mount: "/v1/admin/ai", scope: "user" },
  { file: "admin-ai.ts", method: "POST", path: "/company-budget", mount: "/v1/admin/ai", scope: "user" },
  { file: "admin-ai.ts", method: "POST", path: "/budget/release", mount: "/v1/admin/ai", scope: "user" },
  { file: "billing.ts", method: "GET", path: "/usage", mount: "/v1/admin/billing", scope: "user" },
  { file: "billing.ts", method: "POST", path: "/topups", mount: "/v1/admin/billing", scope: "user" },
  { file: "billing.ts", method: "GET", path: "/packs", mount: "/v1/admin/billing", scope: "user" },
  { file: "billing.ts", method: "POST", path: "/packs", mount: "/v1/admin/billing", scope: "user" },
  { file: "billing.ts", method: "GET", path: "/claims", mount: "/v1/admin/billing", scope: "user" },
  { file: "billing.ts", method: "POST", path: "/claims", mount: "/v1/admin/billing", scope: "user" },
  { file: "billing.ts", method: "GET", path: "/offers", mount: "/v1/shops/:shopId/billing", scope: "shop", permission: "billing.read" },
  { file: "billing.ts", method: "POST", path: "/checkout", mount: "/v1/shops/:shopId/billing", scope: "shop", permission: "billing.manage" },
  { file: "billing.ts", method: "POST", path: "/manage", mount: "/v1/shops/:shopId/billing", scope: "shop", permission: "billing.manage" },
  { file: "billing.ts", method: "GET", path: "/prices", mount: "/v1/admin/billing", scope: "user" },
  { file: "billing.ts", method: "POST", path: "/prices", mount: "/v1/admin/billing", scope: "user" },
  { file: "billing.ts", method: "GET", path: "/plans", mount: "/v1/admin/billing", scope: "user" },
  { file: "billing.ts", method: "POST", path: "/plans", mount: "/v1/admin/billing", scope: "user" },
  { file: "billing.ts", method: "GET", path: "/shops", mount: "/v1/admin/billing", scope: "user" },
  { file: "billing.ts", method: "POST", path: "/subscription", mount: "/v1/admin/billing", scope: "user" },
  { file: "billing.ts", method: "POST", path: "/override", mount: "/v1/admin/billing", scope: "user" },
  { file: "email-address.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/email-address", scope: "shop", permission: "integrations.manage" },
  { file: "email-address.ts", method: "POST", path: "/", mount: "/v1/shops/:shopId/email-address", scope: "shop", permission: "integrations.manage" },
  { file: "google-sheets-connection.ts", method: "POST", path: "/disconnect", mount: "/v1/shops/:shopId/google-sheets", scope: "shop", permission: "integrations.manage" },
  { file: "woocommerce-connection.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/woocommerce", scope: "shop", permission: "integrations.manage" },
  { file: "woocommerce-connection.ts", method: "GET", path: "/orders", mount: "/v1/shops/:shopId/woocommerce", scope: "shop", permission: "integrations.manage" },
  { file: "woocommerce-connection.ts", method: "POST", path: "/connect", mount: "/v1/shops/:shopId/woocommerce", scope: "shop", permission: "integrations.manage" },
  { file: "woocommerce-connection.ts", method: "POST", path: "/disconnect", mount: "/v1/shops/:shopId/woocommerce", scope: "shop", permission: "integrations.manage" },
  { file: "inventory.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/inventory", scope: "shop", permission: "inventory.read" },
  { file: "inventory.ts", method: "POST", path: "/adjustments", mount: "/v1/shops/:shopId/inventory", scope: "shop", permission: "inventory.adjust" },
  { file: "inventory.ts", method: "GET", path: "/:variantId/movements", mount: "/v1/shops/:shopId/inventory", scope: "shop", permission: "inventory.read" },
  { file: "customers.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/customers", scope: "shop", permission: "conversations.read" },
  { file: "customers.ts", method: "POST", path: "/", mount: "/v1/shops/:shopId/customers", scope: "shop", permission: "messages.send" },
  { file: "customers.ts", method: "GET", path: "/:customerId", mount: "/v1/shops/:shopId/customers", scope: "shop", permission: "conversations.read" },
  { file: "customers.ts", method: "PATCH", path: "/:customerId", mount: "/v1/shops/:shopId/customers", scope: "shop", permission: "messages.send" },
  { file: "customers.ts", method: "POST", path: "/:customerId/addresses", mount: "/v1/shops/:shopId/customers", scope: "shop", permission: "messages.send" },
  { file: "customers.ts", method: "PATCH", path: "/:customerId/addresses/:addressId", mount: "/v1/shops/:shopId/customers", scope: "shop", permission: "messages.send" },
  { file: "customers.ts", method: "DELETE", path: "/:customerId/addresses/:addressId", mount: "/v1/shops/:shopId/customers", scope: "shop", permission: "messages.send" },
  { file: "conversations.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/conversations", scope: "shop", permission: "conversations.read" },
  { file: "conversations.ts", method: "GET", path: "/:conversationId", mount: "/v1/shops/:shopId/conversations", scope: "shop", permission: "conversations.read" },
  { file: "conversations.ts", method: "GET", path: "/:conversationId/messages", mount: "/v1/shops/:shopId/conversations", scope: "shop", permission: "conversations.read" },
  { file: "conversations.ts", method: "POST", path: "/:conversationId/messages", mount: "/v1/shops/:shopId/conversations", scope: "shop", permission: "messages.send" },
  { file: "conversations.ts", method: "PATCH", path: "/:conversationId", mount: "/v1/shops/:shopId/conversations", scope: "shop", permission: "messages.send" },
  { file: "conversations.ts", method: "POST", path: "/:conversationId/read", mount: "/v1/shops/:shopId/conversations", scope: "shop", permission: "conversations.read" },
  { file: "message-media.ts", method: "POST", path: "/:conversationId/messages/:messageId/media-link", mount: "/v1/shops/:shopId/conversations", scope: "shop", permission: "conversations.read" },
  // Phase 174: the courier routes.
  { file: "courier.ts", method: "GET", path: "/exceptions", mount: "/v1/shops/:shopId/courier", scope: "shop", permission: "delivery.assign" },
  { file: "courier.ts", method: "GET", path: "/jobs", mount: "/v1/shops/:shopId/courier", scope: "shop", permission: "delivery.assign" },
  { file: "courier.ts", method: "POST", path: "/jobs", mount: "/v1/shops/:shopId/courier", scope: "shop", permission: "delivery.assign" },
  { file: "courier.ts", method: "POST", path: "/jobs/:jobId/retry", mount: "/v1/shops/:shopId/courier", scope: "shop", permission: "delivery.assign" },
  { file: "courier.ts", method: "POST", path: "/jobs/:jobId/cancel", mount: "/v1/shops/:shopId/courier", scope: "shop", permission: "delivery.assign" },
  { file: "courier.ts", method: "POST", path: "/jobs/:jobId/cash", mount: "/v1/shops/:shopId/courier", scope: "shop", permission: "delivery.assign" },
  { file: "courier.ts", method: "GET", path: "/settings", mount: "/v1/shops/:shopId/courier", scope: "shop", permission: "integrations.manage" },
  { file: "courier.ts", method: "PUT", path: "/settings/:courierKey", mount: "/v1/shops/:shopId/courier", scope: "shop", permission: "integrations.manage" },
  { file: "courier.ts", method: "GET", path: "/policy", mount: "/v1/shops/:shopId/courier", scope: "shop", permission: "integrations.manage" },
  { file: "courier.ts", method: "PUT", path: "/policy", mount: "/v1/shops/:shopId/courier", scope: "shop", permission: "integrations.manage" },
  // Phase 118: the delivery routes (one permission each).
  { file: "deliveries.ts", method: "POST", path: "/", mount: "/v1/shops/:shopId/deliveries", scope: "shop", permission: "delivery.assign" },
  { file: "deliveries.ts", method: "GET", path: "/", mount: "/v1/shops/:shopId/deliveries", scope: "shop", permission: "delivery.read" },
  { file: "deliveries.ts", method: "GET", path: "/:deliveryId", mount: "/v1/shops/:shopId/deliveries", scope: "shop", permission: "delivery.read" },
  { file: "deliveries.ts", method: "GET", path: "/:deliveryId/history", mount: "/v1/shops/:shopId/deliveries", scope: "shop", permission: "delivery.assign" },
  { file: "deliveries.ts", method: "POST", path: "/:deliveryId/assign", mount: "/v1/shops/:shopId/deliveries", scope: "shop", permission: "delivery.assign" },
  { file: "deliveries.ts", method: "POST", path: "/:deliveryId/pick-up", mount: "/v1/shops/:shopId/deliveries", scope: "shop", permission: "delivery.update" },
  { file: "deliveries.ts", method: "POST", path: "/:deliveryId/start-transit", mount: "/v1/shops/:shopId/deliveries", scope: "shop", permission: "delivery.update" },
  { file: "deliveries.ts", method: "POST", path: "/:deliveryId/record-cash", mount: "/v1/shops/:shopId/deliveries", scope: "shop", permission: "delivery.update" },
  { file: "deliveries.ts", method: "POST", path: "/:deliveryId/deliver", mount: "/v1/shops/:shopId/deliveries", scope: "shop", permission: "delivery.update" },
  { file: "deliveries.ts", method: "POST", path: "/:deliveryId/fail", mount: "/v1/shops/:shopId/deliveries", scope: "shop", permission: "delivery.update" },
  { file: "deliveries.ts", method: "POST", path: "/:deliveryId/return", mount: "/v1/shops/:shopId/deliveries", scope: "shop", permission: "delivery.assign" },
  { file: "deliveries.ts", method: "POST", path: "/:deliveryId/cancel", mount: "/v1/shops/:shopId/deliveries", scope: "shop", permission: "delivery.assign" },
  { file: "deliveries.ts", method: "POST", path: "/:deliveryId/settle", mount: "/v1/shops/:shopId/deliveries", scope: "shop", permission: "delivery.assign" },
];

/** URL prefixes the app may mount. Anything else (for example /admin) needs a registry change and review. */
export const ALLOWED_MOUNTS: readonly string[] = ["/v1/public/cashflow", "/v1/shops/:shopId/cashflow", "/v1/admin/ai-setup", "/v1/shops/:shopId/ai/customer-chat", "/v1/admin/shops", "/v1/admin/jobs", "/v1/admin/health", "/v1/admin/support", "/v1/shops/:shopId/support-access", "/v1/client-errors", "/v1/shops/:shopId/meta-chat", "/v1/shops/:shopId/sms", "/v1/admin/sms", "/v1/shops/:shopId/billing", "/v1/admin/billing", "/v1/admin/ai", "/v1/shops/:shopId/email-address", "/v1", "/v1/config", "/v1/shops", "/v1/shops/:shopId/audit", "/v1/shops/:shopId/privacy", "/v1/shops/:shopId/onboarding", "/v1/shops/:shopId/settings", "/v1/shops/:shopId/products", "/v1/shops/:shopId/products/import", "/v1/shops/:shopId/inventory", "/v1/shops/:shopId/customers", "/v1/shops/:shopId/conversations", "/v1/shops/:shopId/catalog-page", "/v1/public/catalog", "/v1/public/chat", "/v1/shops/:shopId/web-chat", "/v1/shops/:shopId/whatsapp", "/v1/shops/:shopId/notifications", "/v1/shops/:shopId/ai/prompts", "/v1/shops/:shopId/ai/limits", "/v1/shops/:shopId/ai/assistant", "/v1/shops/:shopId/ai/memory", "/v1/shops/:shopId/ai/proposals", "/v1/shops/:shopId/ai/recommendations", "/webhooks", "/v1/catalog", "/v1/shops/:shopId/orders", "/v1/shops/:shopId/payments", "/v1/shops/:shopId/refunds", "/v1/shops/:shopId/returns", "/v1/admin/company-ai", "/v1/me/delete", "/v1/shops/:shopId/ai/assistant-setup", "/v1/admin/feature-flags", "/v1/shops/:shopId/telegram", "/v1/shops/:shopId/shopify", "/v1/shops/:shopId/woocommerce", "/v1/shops/:shopId/google-sheets", "/v1/shops/:shopId/deliveries", "/v1/shops/:shopId/courier", "/v1/shops/:shopId/ai/notes", "/v1/shops/:shopId/ai/followups", "/v1/shops/:shopId/ai/logistics"];

/** Storage buckets (phase 13 and later). Each needs a path rule starting with shop_id/ and a policy test. */
export const STORAGE_BUCKETS: readonly string[] = ["customer-media"];

/**
 * Background job types = the queues of backend/src/jobs/catalog.ts (phase 18). A shop job carries `{ eventId, shopId }` only and runs through
 * inJobTx(shopId) with the shop of the leased row; a platform job (the cron sweeps) works shop by shop through narrow functions. A test
 * checks this list equals the catalog.
 */
export const JOB_TYPES: readonly string[] = [
  "outbox.deliver",
  "webhook.process",
  "agent.run",
  "maintenance.stock_expire",
  "maintenance.stock_drift",
  "maintenance.shopify_reconcile",
  "maintenance.woocommerce_sync",
  "maintenance.google_sheets_sync",
  "maintenance.purge_webhook_payloads",
  "maintenance.purge_outbox",
  "maintenance.purge_request_keys",
  "maintenance.rewrap_credentials",
  "maintenance.queue_stats",
  "maintenance.retention",
  "maintenance.media_delete",
  "maintenance.proposal_sweep",
  "maintenance.platform_reports",
  "maintenance.account_erase",
  "maintenance.courier_reliability",
  "maintenance.delivery_exceptions",
  "maintenance.health_alert",
  "maintenance.platform_prompt_eval",
];

/** Admin surfaces (phase 51 and 52): none exist. Mounting /admin before they are registered fails the guard. */
export const ADMIN_SURFACES: readonly string[] = [];
