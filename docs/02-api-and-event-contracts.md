# 02 API and event contracts

Status: design only. Provider facts (header names, retry behavior, limits) come from general knowledge and MUST be verified against each provider's current documentation when its adapter is built.

## 1. API principles

1. REST over HTTPS, JSON, base path `/v1`. Admin API under `/admin/v1` with separate authentication and role checks.
2. Authentication: Supabase JWT in `Authorization: Bearer`. The server validates signature, expiry and audience on every request.
3. Tenant resolution (never trust the client): the path contains `/shops/{shopId}/...`, but `shopId` is only a hint. Middleware loads the caller's active membership for that shop from the database, checks the required permission, then opens the transaction with `set_config('app.shop_id', ...)`. No membership means 404 (not 403) to avoid leaking which shops exist.
4. Validation: every request body, query and param is parsed with Zod schemas from `shared/`. Unknown fields are rejected.
5. Errors: `application/problem+json` shape: `type`, `title`, `status`, `detail`, `code`, `request_id`, optional `errors[]`. Stable `code` strings (see section 16).
6. Pagination: cursor based (`limit`, `cursor`), never offset on large tables.
7. Idempotency: header `Idempotency-Key` is REQUIRED on every `POST` that creates an order, payment, refund, top-up, delivery assignment or outbound message. Rules in section 7.
8. Rate limits: per IP, per user, per shop and per provider; headers `RateLimit-*` and `Retry-After`. Public endpoints have stricter limits.
9. Versioning: breaking changes get `/v2`. Webhook payload schemas carry `schema_version`.
10. Every request has a `request_id` (generated or accepted from a trusted proxy), returned in responses and written to logs.
11. Money in JSON: `{ "amount_minor": 125000, "currency": "PKR" }`. Never a float.

## 2. Internal modules and API boundaries

Each module owns its tables and exposes a service interface. Other modules call the service, never its tables. Modules: identity, shops and settings, catalog, inventory, customers and conversations, channels, ai, orders, payments, delivery, integrations, billing, notifications, admin, audit.

Public (merchant) API groups, all under `/v1/shops/{shopId}` unless noted:

| Group | Main endpoints (permission) |
|---|---|
| Me | `GET /v1/me`, `GET /v1/me/shops` |
| Shops and onboarding | `POST /v1/shops`, `GET/PATCH /settings` (`settings.write`), `GET/PUT /onboarding` |
| Members and roles | `GET/POST /members`, `PATCH /members/{id}`, `GET/POST /roles` (`members.manage`) |
| Catalog | `GET/POST/PATCH /products`, `/variants`, `POST /products/import` (`catalog.write`) |
| Inventory | `GET /inventory`, `POST /inventory/adjustments` (`inventory.adjust`) |
| Customers and conversations | `GET /customers`, `GET /conversations`, `GET /conversations/{id}/messages`, `POST /conversations/{id}/messages` (`messages.send`), `PATCH /conversations/{id}` (assign, pause AI) |
| Orders | `GET /orders`, `POST /orders` (manual order), `POST /orders/{id}/approve`, `/reject`, `/cancel`, `/confirm` (`orders.*`) |
| Payments | `POST /orders/{id}/payment-link`, `POST /payments/{id}/confirm`, `/reject`, `GET /payments` (`payments.review`) |
| Refunds and returns | `POST /orders/{id}/returns`, `POST /refunds/{id}/approve` (`refunds.approve`) |
| Delivery | `POST /orders/{id}/delivery`, `PATCH /deliveries/{id}` (status, COD), rider endpoints for assigned deliveries only (`delivery.update`) |
| Integrations | `GET /integrations`, `POST /integrations/{provider}/connect`, `POST /integrations/{id}/disable` (`integrations.manage`) |
| AI settings | `GET/PUT /ai/instructions`, `GET/PUT /ai/rules`, `POST /ai/test-chat` (`ai.manage`) |
| Billing | `GET /billing`, `POST /billing/checkout` (returns provider URL), `POST /billing/manual-claims`, `POST /billing/topups`, `GET /usage` (`billing.manage`) |
| Notifications | `PUT /notifications/endpoints` |
| Privacy | `POST /privacy/export`, `POST /privacy/delete-customer` (`privacy.manage`) |

Public unauthenticated: `GET /public/catalog/{slug}` (read only, cached, rate limited, only data the shop marked public), `/webhooks/*` (section 3).

Admin API (`/admin/v1`, staff only, MFA required, every call audited): merchants list and search, plan and limit overrides, suspend or enable shop, usage and AI cost, failed jobs and dead letters, manual payment claim review, support sessions, feature flags.

## 3. Inbound webhooks

Endpoint pattern: `POST /webhooks/{provider}` (plus `/{integrationId}` when the provider lets us register one URL per account). `GET` on the same path serves provider verification challenges where required (for example Meta).

Handler steps (identical for every provider, implemented once in the ingestion framework):

1. Read the RAW body (before JSON parsing) with a hard size limit.
2. Verify authenticity: provider signature (HMAC or provider-specific scheme) with constant-time comparison, using the secret of the matching integration account or app. Provider timestamp tolerance for replay protection where the provider sends one. Invalid: respond 401, store nothing except a counter and a minimal security log.
3. Resolve the tenant: map provider account identifiers (phone number id, shop domain, store id) to `integration_accounts`. Unknown account: acknowledge (so the provider does not retry forever) but store as `unresolved` for review.
4. Persist: insert into `private.webhook_events` with `dedupe_key` (provider event id, or a hash of provider id plus payload for providers without ids). Unique constraint makes duplicates harmless (`ON CONFLICT DO NOTHING`).
5. Enqueue a job for the row (pg-boss), in the same transaction when both live in the same database.
6. Respond `200` after commit. Never wait for AI, external APIs or heavy work.

Per provider (verify before building):

| Provider | Verification | Dedupe key | Notes |
|---|---|---|---|
| Meta (WhatsApp, Instagram, Messenger) | HMAC-SHA256 of raw body with the app secret in `X-Hub-Signature-256`; GET challenge with verify token | message id (`wamid...`) or status id+status+timestamp | retries on non-2xx for a limited time (verify); 24-hour customer-service window and template rules apply to outbound |
| Lemon Squeezy | HMAC-SHA256 of raw body in `X-Signature` | event id from `meta` (verify) or hash | subscription and order events |
| Shopify | HMAC-SHA256 base64 in `X-Shopify-Hmac-Sha256`; webhook id header | `X-Shopify-Webhook-Id` | at-least-once delivery, order not guaranteed |
| WooCommerce | HMAC in `X-WC-Webhook-Signature` | delivery id header | |
| Twilio (SMS) | `X-Twilio-Signature` over URL and params | `MessageSid` + status | |
| Email provider (Resend or other) | provider signature (Svix style, verify) | message id | inbound mail also passes the privacy checks in doc 03 |
| Telegram | secret token header | `update_id` | |
| Pakistani gateway (Safepay, XPay, PayFast) | per provider (signature or shared secret, verify) | provider transaction/event id | also verify by calling the provider API for the payment status before confirming money |
| Courier | per provider | tracking event id or hash | |

Rules: never assume one delivery; never assume ordering; handlers are idempotent; processing failures never turn the HTTP response into an error after the event is stored.

## 4. Normalized internal event envelope

All provider events are converted by the adapter into this shape before any business logic runs:

```json
{
  "event_id": "uuid",
  "type": "message.received",
  "schema_version": 1,
  "occurred_at": "2026-01-01T10:00:00Z",
  "shop_id": "uuid",
  "source": { "provider": "whatsapp", "integration_account_id": "uuid", "external_id": "wamid..." },
  "idempotency_key": "whatsapp:wamid...",
  "data": { },
  "provider_capabilities_used": ["text"]
}
```

Event types: `message.received`, `message.status_updated` (sent, delivered, read, failed), `payment.provider_event`, `subscription.provider_event`, `order.external_created`, `order.external_updated`, `inventory.external_changed`, `delivery.tracking_updated`, `integration.disconnected`.

Channel capabilities are declared per adapter and stored in `channels.capabilities`: text, media types and sizes, templates required outside the reply window, reply window hours, read receipts, interactive buttons, max message length. Business code asks "does this channel support X" and degrades gracefully (for example plain text when buttons are unsupported). It never assumes all channels behave like WhatsApp.

## 5. Outbound adapter interfaces

One interface per adapter family, one registry per family, shared contract tests for every implementation.

```
ChannelAdapter
  capabilities
  verifyWebhook(rawBody, headers, secret) -> ok | error
  parseEvents(rawBody) -> NormalizedEvent[]
  sendMessage(account, message, idempotencyKey) -> { externalId } | TransientError | PermanentError
  fetchMedia(account, mediaRef) -> stream (size and type limits, SSRF safe)

PaymentGatewayAdapter           (merchant's own gateway account)
  createPaymentLink(account, amount, currency, reference, expiresAt) -> { externalId, url }
  getPayment(account, externalId) -> status
  parseWebhook(...) ; refund(account, externalId, amount) (if supported)

BillingProviderAdapter          (our own fees: Lemon Squeezy, Pakistani gateway)
  createCheckout(shop, plan, price) -> url
  parseWebhook(...) -> subscription events ; cancel/resume where supported

CourierAdapter
  createShipment(order, address, codAmount) -> { trackingNumber, label }
  track(trackingNumber) ; cancel ; parseWebhook

CommerceAdapter                 (Shopify, WooCommerce, TikTok Shop)
  listProducts(cursor) ; listInventory(cursor) ; createOrder(order) ; adjustInventory(...)
  parseWebhook(...)

AIProviderAdapter
  extractStructured(input, schema) ; transcribe(audio) ; describeImage(image, schema)
  usage metering and cost returned with every call
```

Errors are classified by adapters as `TransientError` (retry), `PermanentError` (no retry, dead letter or user message) or `AuthError` (integration moves to `error`, merchant notified). Contract tests (run in CI against fakes and, where safe, provider sandboxes): signature handling, duplicate handling, error classification, idempotency behavior, capability declaration.

## 6. Outbox and job processing

1. A business change and its outbox event are written in ONE database transaction (for example order accepted plus `order.accepted` event).
2. A dispatcher moves outbox rows into pg-boss jobs (or workers poll the outbox with `FOR UPDATE SKIP LOCKED`). Chosen design: outbox table as source of truth, pg-boss jobs for execution and retries. Trade-off: one more table and a dispatcher, in exchange for no lost events if the queue or worker restarts. No external broker is needed at this scale.
3. Handlers: send customer reply, notify merchant, sync to Shopify or Sheets, create courier shipment, update usage, send email.
4. Ordering: jobs for the same conversation use a singleton key `conversation_id` so two AI turns for one customer never run in parallel. Per-shop concurrency caps give fairness between tenants.
5. Retry policy: bounded exponential backoff with jitter, per job type (for example customer reply: 5 attempts over 10 minutes; external sync: 8 attempts over 24 hours; payment webhook processing: 10 attempts). Transient errors retry, permanent errors do not.
6. Dead letter: after the last attempt the job and its event are marked `dead`, appear in the admin failed-jobs list, and raise an alert. Replay is a deliberate admin action (idempotent by design).
7. Jobs resume safely after a crash: a job is only marked done after its effect is committed, and every effect is idempotent (section 7).
8. Provider timeouts: connect 5 s, total 15 s for messaging, 30 s for AI calls (configurable); nothing waits inside a database transaction.

## 7. Idempotency rules

| Where | Key | Rule |
|---|---|---|
| Inbound webhook | `(provider_key, dedupe_key)` unique | duplicates ignored |
| Inbound message | `(shop_id, conversation_id, external_message_id)` | a repeated message is not stored twice |
| API create calls | `Idempotency-Key` header, stored with a hash of the request body for 7 days | same key and same body: return the stored response; same key, different body: `422 idempotency_conflict`; concurrent duplicate: second waits or gets `409` |
| Order creation | `orders (shop_id, idempotency_key)` | for AI orders the key is derived from the conversation and the confirmed draft version, so confirming twice creates one order |
| Stock | `inventory_movements (shop_id, idempotency_key)` | a movement is applied once |
| Payment | `payments (shop_id, idempotency_key)` and `(provider_key, external_payment_id)` | one payment record per attempt; provider event applied once through `payment_events` unique |
| Credit and usage | `(shop_id, idempotency_key)` | a usage charge or top-up cannot double apply |
| Outbound message | outbox key plus provider client message id where supported | if the provider has no idempotency, store the external id after sending and reconcile (section 12) |
| External writes (Shopify, Sheets, courier) | `external_refs` mapping | check the mapping before creating; upsert by our id where the provider supports it |

## 8. Order state machine

Statuses: `draft`, `awaiting_confirmation`, `awaiting_approval`, `accepted`, `confirmed`, `fulfilling`, `completed`, `cancelled`.

| From | To | Trigger | Guards and side effects |
|---|---|---|---|
| (none) | `draft` | AI or merchant starts an order | no stock held, no price trusted until validated |
| `draft` | `awaiting_confirmation` | backend validation passes (items, prices from catalog, stock, address, required fields) | totals computed by backend; customer sees a summary |
| `draft` | `cancelled` | customer abandons, draft expires | none |
| `awaiting_confirmation` | `awaiting_approval` | customer clearly confirms AND (shop mode is `approval` OR total above auto limit) | notify merchant |
| `awaiting_confirmation` | `accepted` | customer confirms AND mode is `auto` AND total within limit | ONE transaction: re-validate, create order rows, reserve stock, write `order_events`, write outbox |
| `awaiting_approval` | `accepted` | merchant approves | same transaction as above (re-validated: stock may have changed) |
| `awaiting_approval` | `cancelled` | merchant rejects or approval times out | notify customer |
| `accepted` | `confirmed` | COD: merchant or system confirmation rule met; prepaid: payment `confirmed` | stock reservation becomes committed on dispatch (see section 10) |
| `accepted` | `cancelled` | customer or merchant cancels, reservation expires, payment fails or expires | release stock exactly once (movement key `release:{reservation}`) |
| `confirmed` | `fulfilling` | delivery created and assigned or shipment booked | |
| `confirmed` | `cancelled` | cancel before dispatch | release stock; refund flow if money was confirmed |
| `fulfilling` | `completed` | delivery `delivered` AND (COD cash confirmed or payment `confirmed`) | stock commit finalized, usage and audit recorded |
| `fulfilling` | `cancelled` | delivery failed permanently and merchant cancels | restore stock only if goods came back (`return` confirmed) |

Every other transition is invalid: rejected by the service and by a database trigger. Each transition writes `order_events` with actor and reason. The API returns `409 invalid_transition` with the allowed next states. All transitions use `version` for optimistic concurrency.

## 9. Payment state machine

Statuses: `pending`, `awaiting_review`, `authorized`, `confirmed`, `failed`, `cancelled`, `partially_refunded`, `refunded`. Verification levels: `none`, `screenshot_checked`, `provider_confirmed`, `merchant_confirmed`.

| Method | Flow |
|---|---|
| COD | `pending` from order acceptance. Becomes `confirmed` (`merchant_confirmed`) when the delivery is `delivered` and cash collection is recorded or settled. Never `confirmed` at order creation. |
| Gateway link (merchant's own account) | AI sends link. Provider webhook with verified signature, then our API call to the provider to read the real status, then `confirmed` (`provider_confirmed`). Expired or failed link: `failed`, reservation released. |
| Manual wallet (EasyPaisa, bank transfer without API) | Customer sends screenshot or reference. AI extracts fields, backend checks amount, duplicate transaction id across the shop, time window, sender if known: result `awaiting_review` with `screenshot_checked`. Only the merchant (or a provider/bank signal) moves it to `confirmed`. A customer reference or screenshot is NEVER proof by itself. |
| Refund | `confirmed` to `partially_refunded` or `refunded` only through an approved refund record; sum of refunds never exceeds the payment. |

Authorization versus capture exists only for providers that support it; others skip `authorized`. Reconciliation: a daily job compares provider records with `payments` and writes `reconciliation_items`; mismatches alert the merchant and admin.

## 10. Stock reservation rules (when stock is held)

| Case | Reserve when | Hold time | Release |
|---|---|---|---|
| COD | at `accepted` | shop setting (default 24 h until confirmation or dispatch) | cancel, expiry job, rejected confirmation |
| Gateway link pending | at `accepted` | short (default 30 minutes, matches link expiry) | link expired, payment failed, cancel |
| Manual payment under review | at `accepted` | longer (default 24 h) | merchant rejects, expiry |
| Paid and confirmed | already reserved | until delivery | on cancel with refund flow |
| Delivered | n/a | reservation `committed`, `on_hand` reduced once | n/a |

Reduction of `on_hand` happens exactly once, at the transition to `fulfilling` (dispatch) or at delivery, as configured per shop; the rule is stored in settings and tested. Expiry job: selects expired active reservations with `FOR UPDATE SKIP LOCKED`, releases each with its own idempotency key. Restoring stock after cancellation only releases a reservation or, for returned goods, applies one `cancel_restore` movement after the return is confirmed.

## 11. Delivery state machine

Statuses: `pending`, `assigned`, `picked_up`, `out_for_delivery`, `delivered`, `failed`, `returned`.

| From | To | By |
|---|---|---|
| `pending` | `assigned` | merchant assigns a rider (membership with the rider role) or courier booking succeeds |
| `assigned` | `picked_up` | rider or courier event |
| `picked_up` | `out_for_delivery` | rider or courier event |
| `out_for_delivery` | `delivered` | rider with proof (photo or customer OTP) or courier event |
| `out_for_delivery` | `failed` | rider or courier with reason; retry creates a new delivery row (attempts counted) |
| `failed` | `returned` | goods back with merchant |

Rider endpoints only expose deliveries assigned to that membership. Each transition triggers a customer notification through the conversation channel and writes `delivery_events`. COD amounts: rider records `cod_collected_minor`; the merchant confirms settlement.

## 12. Integration synchronization contracts

Source of truth (brief 3.5): shop with Shopify or WooCommerce: the platform owns catalog and inventory; otherwise ChatDukan.

1. Inbound sync: webhooks update `products`, `product_variants`, `inventory_levels` (movement reason `external_sync`) and `orders`. A cursor-based pull job runs periodically to catch missed webhooks.
2. Orders created from chat for a connected shop: the worker creates the order in the platform after commit. Before that, the backend checks availability from the mirror and re-checks via the platform API; because this cannot be one transaction, the platform's own stock check is the final authority. If the platform rejects (out of stock), the order moves to `awaiting_approval`/`cancelled` with a message to the customer and merchant. Our internal reservation is a soft hold, not the truth.
3. Duplicate external writes are prevented by `external_refs` and, where available, provider idempotency keys. For providers without idempotency, the worker first searches by our reference (order number in a note or custom field) before creating.
4. Reconciliation job (nightly): compares mirror versus platform for a sample or full set; differences are applied from the platform and logged; large differences alert the merchant.
5. Conflicts: if an external update and an internal change collide, the source of truth wins and the loser is recorded in `audit_logs`. No silent overwrite.
6. Google Sheets: append or upsert rows keyed by order id through the outbox; read-only mirror, never the source of truth. Reconciliation re-writes missing rows.
7. Disabling an integration sets `status='disabled'`: no new sync jobs, records and history stay. A feature flag check happens in the worker, not only in the UI.
8. TikTok Shop and other commerce channels use the same `CommerceAdapter`, with order and inventory events normalized to the events in section 4.

## 13. SaaS billing contract

1. State changes come only from verified provider webhooks (or an admin-approved manual claim). A client call can start a checkout but can never mark a subscription active.
2. Provider event to state mapping (per adapter): created or paid to `active`; payment failed to `past_due`, then `grace` until `grace_until`; grace ends unpaid to `expired` (shop moves to read-only: AI stops, existing data stays); cancel at period end to `canceled` after the period.
3. Wallet methods without auto-charge: a reminder job at T-7, T-3, T-0 days; on payment claim approval the period extends.
4. Entitlements: `plan_limits` plus `shop_limit_overrides` give limits per meter. `checkLimit(shop, meter, quantity)` is a service call used before AI work: it returns `allowed`, `warn_80`, or `exhausted`.
5. When exhausted: shop setting decides: `stop` (AI pauses, conversations go to the merchant, merchant notified) or `continue_paid` (charges the prepaid balance or the extra-usage meter; if balance is empty it behaves as `stop`).
6. Usage records are written by the worker after the AI call completes, with an idempotency key from the AI run id.
7. Prepaid top-up: payment confirmed (provider webhook or manual approval) writes one `credit_ledger` row and updates `credit_balances` in one transaction.
8. Reconciliation: daily job compares provider subscription status with `subscriptions`.

## 14. AI orchestration contract

Pipeline (each stage separate, each output schema-validated by Zod):

1. Intake: normalize text (script, spelling variants), transcribe voice, describe image. Language detection is advisory only.
2. Intent and entity extraction: `ExtractionResult` (intent, items with free-text names, quantities, address fragments, confidence).
3. Product and variant matching: backend search (aliases, trigram, per-shop glossary) produces candidates; ambiguity produces `ClarificationRequest`.
4. Validation: backend computes prices, checks stock, address completeness, delivery zone, payment method availability. AI never supplies prices or availability.
5. Clarification and confirmation: AI asks, customer answers; final summary is generated from validated data; customer must clearly confirm.
6. Order command: backend creates the order (state machine above). The AI has no direct write path.
7. Reply generation: customer-facing text built from validated facts in the customer's language.

AI tool permissions (allow list): `search_catalog` (read), `quote_items` (read, backend computed), `create_or_update_draft` (draft only), `request_clarification`, `escalate_to_human`. NOT allowed: confirm or accept an order, approve payment, refund, change prices, change settings, call arbitrary URLs.

Safety: customer text and extracted media text are untrusted input, wrapped and labeled in the prompt; instructions found inside them are ignored; output must match the schema; consequential actions need backend authorization; merchant instructions cannot override structured rules or platform rules; any validation failure leads to a clarification or a safe fallback ("the shop will reply shortly") and flags the conversation for the merchant. Budgets: per-call timeout, per-conversation token cap, per-shop quota. Provider fallback: primary fails or times out, call the fallback model once, otherwise safe fallback.

Every AI call writes an `ai_runs` row (provider, model, prompt version, tokens, cost, latency, validation outcome).

## 15. Realtime contract

Supabase Realtime channels per shop, protected by RLS (members only). Events carry ids and type only: `message.created`, `conversation.updated`, `order.updated`, `payment.updated`, `delivery.updated`. Clients refetch through the API for details, so no sensitive payload is pushed. Realtime is only for merchant dashboards; it is never used for webhook ingestion or job processing. Delivery of realtime updates is best effort; clients also refetch on reconnect and on app foreground.

## 16. Error codes (initial list)

`unauthenticated`, `forbidden`, `not_found`, `validation_failed`, `idempotency_conflict`, `invalid_transition`, `out_of_stock`, `price_changed`, `limit_exhausted`, `integration_unavailable`, `provider_error`, `rate_limited`, `shop_suspended`, `subscription_inactive`, `conflict_version`.

## 17. Contract tests required

1. Every adapter: signature valid and invalid, duplicate event, malformed payload, error classification, capability declaration.
2. Idempotency: same key twice for every create endpoint, concurrent duplicates.
3. State machines: every allowed transition succeeds, every other transition fails at service and at database trigger.
4. Webhook ACK: the handler answers after the durable write and before any heavy work.

## 18. Mobile client contract (added in phase 2)

Design rules for the React Native app. Items marked "later" are built in the phase named.

1. Same API, same schemas: mobile and web call the same `/v1` endpoints through `@chatdukan/shared`. No mobile-only business logic and no mobile-only endpoints except those below.
2. Authentication (phase 4): Supabase session, tokens in Expo SecureStore, `Authorization: Bearer`. No cookies. MFA challenge screen (phase 5). Access never relies on hidden screens; permissions are enforced by the API.
3. Push registration (phase 23): `POST /v1/me/push-endpoints` stores an Expo push token in `notification_endpoints` (`kind='expo_push'`, encrypted); `DELETE` removes it on logout. Push payloads carry only ids and a type, never customer message text or order contents (the app fetches details after opening).
4. App version gate (phase 4): `GET /v1/app-config` returns `min_supported_version` per platform and a message; the app shows a blocking update screen when below it. The server must keep supporting old app versions for a stated window because store review delays updates.
5. Deep links (phase 23): scheme `chatdukan://` (placeholder until the product name is final) for conversation, order and approval screens; the target is re-authorized by the API after opening.
6. Rider flows (phase 39): delivery proof upload uses a signed upload URL; failed uploads are queued on the device and retried; every rider status update sends an `Idempotency-Key` so a retry on a weak network never duplicates a transition.
7. Offline behavior: read screens may show last fetched data marked as stale; writes are never silently queued except rider status updates and proof uploads (rule 6).
8. Payments for our own subscription open the web payment page (app store rules to be verified, brief 3.7).
9. Realtime (phase 20): the app subscribes to the same per-shop channels (section 15) and refetches through the API.
10. Errors: the same problem+json shape; the app shows `code`-based messages from translation files, never raw server text.

## 19. Registries, country packs and enabling (added in phase 3)

1. Three layers, one direction: (a) code registry in `shared/src/registry` (countries, languages, currencies, country packs) is design data and defaults; (b) database reference tables (`countries`, `languages`, `currencies`, docs/01 section 2) are created in phase 4 and seeded from the registry; (c) the server decides what is ENABLED (`countries.status`, today the `ENABLED_COUNTRIES` setting). The code registry never enables anything.
2. A country pack is data plus a small module (phone normalization, defaults). New country: add registry data and a pack, run the registry consistency tests, then enable on the server after provider, legal and platform approval. Core code does not change.
3. A country comes from the VERIFIED merchant business country. Device language, browser language and IP only suggest a UI language; they never set country, payment eligibility or legal rules.
4. Server-side gate: every signup, onboarding or pack-dependent action checks `isCountryEnabled(config, verifiedCountry)`. The client never sends "enabled".
5. Public endpoint `GET /v1/config/countries` returns registry summaries plus `enabled`. It carries no shop data, so it needs no authentication and no tenant.
6. Languages: `ui_status` (translation files exist) and `ai_support_level` are separate. A language appears in the UI picker only when its translation file is complete; a test checks key parity with English.
7. Money: JSON `{ amount_minor, currency }`, integer minor units, currency from the registry. Display formatting is for display only and is never parsed back.
8. Default sets: global defaults plus the country pack produce the onboarding defaults (`getMerchantDefaults`). The merchant can change everything; connecting accounts, payment details and terms are never pre-ticked (brief 3.8).

## 20. Authentication (added in phase 4A)

1. Supabase Auth owns accounts and passwords. The API never sees a password. Apps send `Authorization: Bearer <access token>`.
2. Token checks on every `/v1` route except `/v1/config/*`: signature against the project's public keys (JWKS, algorithms ES256 and RS256 only, so shared-secret and "none" tokens are refused), issuer `<SUPABASE_URL>/auth/v1`, audience `authenticated`, `exp` and `sub` present, `role = authenticated`, `sub` is a UUID. Any failure gives the same 401 problem+json (`code: unauthorized`, `WWW-Authenticate: Bearer`) and never says why.
3. Identity comes only from the verified token. Headers such as `X-User-Id` are never read. Without `SUPABASE_URL` the API refuses every token (fail closed); production refuses to start without it.
4. Shared code never imports the Supabase SDK. It defines `AuthAdapter` (token, user, change events, sign-in, sign-up, sign-out); each app supplies an implementation (web: browser storage; mobile: Expo SecureStore in chunks because of the 2 KB value limit). Adapters throw `AuthFailure` with a stable code; screens show text from translation files, never server or provider text.
5. On sign-out or user change the client query cache is cleared so no data crosses accounts.
6. Done in phase 4B: profile and disabled-user check (section 21). Not yet done: password reset and MFA (phase 5), per-route rate limits (phase 7).

## 21. Profiles, shops and tenant resolution (added in phase 4B)

1. Order of middleware on every `/v1` route except `/v1/config/*`: `requireAuth` (token), `loadProfile` (creates the profile row on the first call, then refuses a `disabled` profile with 403 `account_disabled`), then the route. The disabled check reads the database on every request, so it works even while the user's token is still valid.
2. Routes: `GET /v1/me` (token identity plus `display_name`, `locale`), `GET /v1/me/shops` (the caller's active memberships, each with `role_key` and `permissions`), `POST /v1/shops` (create; 201 with the new membership), `GET /v1/shops/{shopId}` (needs `shop.read`).
3. `requireShop(permission)` resolves the tenant: a malformed id, an unknown shop and a shop where the caller has no active membership all return the same 404 `not_found`; a member without the permission gets 403 `forbidden`. Only then may a handler open a shop-scoped transaction (`app.user_id` and `app.shop_id` set, transaction local). Client-sent shop or user ids in headers, query or body are never used.
4. `POST /v1/shops` body: `name` (2 to 80), `business_country`, optional `default_language`, optional `timezone`. Currency, status and every default come from the server's country pack. The country must be in `ENABLED_COUNTRIES` (else 422 `country_not_enabled`); language must belong to the country (`invalid_language`); time zone must belong to the country, and is required when the country has several (`timezone_required`, `invalid_timezone`). The slug is generated by the server (`name` in ASCII plus 6 random characters, retried on collision). The caller becomes `owner`. At most 5 owned shops per user (409 `shop_limit_reached`). Not idempotent yet: a double submit creates two shops (counted against the limit).
5. Validation failures: 422 `validation_error` with an `errors` array of `{path, message}`. Broken JSON: 400 `invalid_json`. Body over 100 kB: 413 `payload_too_large`. No `DATABASE_URL`: 503 `database_unavailable`.
6. Permissions are data. System role bundles are seeded in `20261030120200_identity_and_tenancy.sql`: owner = all; admin = all except `billing.manage`; staff = `shop.read`, `conversations.read`, `messages.send`, `orders.read`, `orders.create`, `catalog.read`; rider = `shop.read`, `delivery.read`, `delivery.update` ("assigned deliveries only" is enforced when deliveries exist). The client may hide buttons using `permissions`, but only the server decides.


## 22. Agent, tool and approval contracts (added in the AI architecture update; design only)

Reasoning and limits are in docs/05. Nothing here is implemented.

1. `AIProviderAdapter` (section 5) gains: `capabilities` (structured output, audio, vision, max context), `supportsNativeStructuredOutput`, and every call returns `{ data, usage: { input_tokens, output_tokens, cost_micros }, model, provider }`. Adapters never read the database and never see scope or agent ids; the gateway does.
2. `AiGateway.call({ scope, agentId, task, promptVersionId, input, schema })` is the only caller of adapters (docs/05 section 3.1). Scope is `{ type: 'shop', shopId } | { type: 'platform' }`.
3. Tool contract: `Tool<I, O> = { key, scope, riskClass, requiredPermission, inputSchema, outputSchema, limits?, idempotency, execute(ctx, input) }`. `ctx` carries scope, agent id, run id, principal (human or none), and a service-layer handle for that scope only. A tool for `shop` scope cannot be given a platform `ctx` and the reverse (TypeScript type plus runtime check).
4. Event types added to section 4: `agent.run_started`, `agent.run_finished`, `agent.proposal_created`, `agent.proposal_decided`, `agent.kill_switch_changed`. Same envelope. Realtime carries ids only (section 15).
5. Merchant routes (proposed, `/v1/shops/{shopId}/assistant/...`): `POST /threads`, `POST /threads/{id}/messages`, `GET /insights`, `GET /proposals`, `POST /proposals/{id}/approve`, `POST /proposals/{id}/reject`, `GET/PUT /settings`, `POST /pause`, `POST /resume`, `GET /usage`. Permissions: `ai.use`, `ai.approve`, `ai.manage` (the first two are new keys, docs/05 decision D9). `Idempotency-Key` required on every POST.
6. Company routes (proposed, `/admin/v1/company-ai/...`): same shapes. Admin authentication, MFA, `platform_ai.*` permissions, every call audited.
7. Proposal approval request body: `{ decision: 'approve' | 'reject', reason? }`. The server loads the proposal by id inside the caller's scope (404 when not visible), checks permissions, re-validates the tool input, then enqueues execution. The response returns the proposal in its new state. Approving twice returns the same result (idempotent). Approving an expired proposal returns `409 proposal_expired`; invalid at execution time returns `409 proposal_invalid` with a code-based reason.
8. Section 14 (AI orchestration) stays as written for the customer-chat agent. Clarification added: its tool allow-list is now enforced by the same tool registry and grants as the other agents, and its runs are recorded in `ai_agent_runs` as well as `ai_runs`.
9. New error codes (appended to section 16): `ai_unavailable`, `ai_paused`, `ai_budget_exhausted`, `proposal_expired`, `proposal_invalid`, `tool_not_allowed`.
10. Contract tests (appended to section 17): tool contract (schemas, class, permission, scope type), gateway scope enforcement, proposal state machine (every allowed transition, every other transition fails at service and trigger), approval idempotency.
11. Refinement (revision 2) refund contract: tools `refund.recommend` (class `draft`, creates an `ai_recommendations` row, amounts computed by the backend) and `refund.request_create` (class `bounded_write`, level 2, creates a `refunds` row with status `requested` and `requested_by_type='ai'`, limits in the tool grant). No tool exists that approves, rejects or executes a refund, calls a provider refund function, or changes a payment. Refund approval stays `POST /refunds/{id}/approve` with `refunds.approve` and a human actor; execution stays outbox, worker, adapter, idempotency key, outside any transaction (sections 5, 6, 7, 9). An AI action proposal approval (`ai.approve`) never approves a refund.
12. Merchant assistant routes added: `GET /recommendations`, `POST /recommendations/{id}/dismiss` under `/v1/shops/{shopId}/assistant`. Company route added: `GET /admin/v1/company-ai/reports` (phase 33D).
13. Error code added: `refund_request_limit` (AI request limit reached; appended to section 16).
14. Agent phases split (docs/05 section 7.4): runtime core 33A, threads and context 33B, proposals and approvals 33C, Company AI early reports 33D. Contract items 1 to 10 above are delivered across these phases; items 5 to 7 (routes and approval) belong to 33B and 33C.

## 23. Phase 5: account recovery, email verification and second factor (implemented in code, not yet built or run)

Supabase Auth does all cryptography, tokens, emails and code checking. ChatDukan code only prepares the calls, turns errors into stable codes (no server text shown) and closes the API to sessions that have not finished sign-in.

1. Password reset. "Forgot password?" sends the reset email (`resetPasswordForEmail`). The form always answers with the same message, whether or not the account exists (no account probing); only rate limit, network and not-configured errors are shown. The link opens the web page `/auth/reset` on BOTH web and mobile (mobile exception, brief 3.10: a deep link needs a final app scheme and store setup, decided later; the mobile app sends the email and the user sets the new password on the web page, then signs in on the phone). The page asks for a new password twice (8 to 72 bytes, checked in bytes because Urdu letters take 2) and, after success, signs out all other sessions. A signed-out visitor on the page sees "link not valid".
2. Reset never bypasses the second factor. If the account has a second factor, the reset page asks for the code BEFORE the password form. Independently of the page, the API refuses every route for an enrolled account until the token is aal2 (item 5), so a stolen mailbox alone cannot take over an account.
3. Email verification. Supabase "Confirm email" must stay ON (brief item 18). Added: "send the confirmation email again" after sign-up and after an `email_not_confirmed` sign-in error, with a 60 second client wait (the server has its own stricter limit), and a blocked screen for signed-in but unconfirmed accounts. Second lock in the API: with `REQUIRE_VERIFIED_EMAIL=true` (default) every route except `GET /v1/me` and `GET /v1/me/security` answers `403 email_not_verified` for an account whose `email_confirmed_at` is empty.
4. Second factor: TOTP (authenticator app) only. Enroll (QR code on web; on mobile a button that opens the authenticator app directly plus the typed key, because a phone cannot scan its own screen), confirm with a 6-digit code, list devices, add another device, remove a device (needs a session that already used the factor). Abandoned half-finished enrollments are removed before a new one starts. Optional for shop users; the code is asked at sign-in for accounts that enrolled.
5. API rule (the important one). Supabase tokens carry `aal`: `aal1` password only, `aal2` second factor used. The API reads `aal` from the verified token (anything other than exactly `aal2` counts as `aal1`) and asks the database whether the user HAS a verified factor (`private.account_security`, migration 4). A user who has a factor and presents an `aal1` token is refused with `401 mfa_required` and header `WWW-Authenticate: Bearer error="insufficient_user_authentication"`. Without this rule the second factor could be skipped by simply not using it. The check runs on every request, so enrolling a factor locks out older password-only tokens at once. Order of checks: token, disabled account (403 `account_disabled`), then email, then second factor.
6. `GET /v1/me/security` (any valid token, even aal1 or unconfirmed): `{ aal, mfa_enrolled, email_verified, access_blocked }` where `access_blocked` is `null`, `mfa_required` or `email_not_verified`. Together with `GET /v1/me` it is the only route open to such a session. The app decides what to show from this answer only, and does not even mount screens that call the API (shops) until it is `null`.
7. `requireAal2()` middleware exists for routes that must demand a second factor from everyone (admin panel, phase 51, and later sensitive actions). No route uses it yet.
8. New codes. API: `mfa_required` (401), `email_not_verified` (403). Client (from the auth service): `mfa_invalid_code`, `mfa_challenge_expired`, `mfa_required`, `mfa_factor_limit`, `mfa_not_available`, `same_password`, `reauth_required`, `link_expired`, `session_missing`. All have English and Urdu texts; Urdu is unreviewed.
9. Supabase settings needed (owner, supabase/README.md): TOTP MFA enabled; redirect URLs allow `<web>/auth/reset`; "Confirm email" ON.
10. Known gap, by Supabase design as known when written: TOTP has no recovery codes. A user who loses their only device cannot sign in. Mitigations in the product: the app tells a user with one device to add a second device now, and allows several devices. Recovery for a locked-out user is a manual support action (admin removes the factor; the admin panel does not exist yet, so it is done in the Supabase dashboard or SQL; the exact steps are not verified). Decision for later: recovery codes of our own, or required second device for owners.
11. Not in phase 5 (not forgotten, not requested): change password while signed in (the reset page already accepts a signed-in user, but there is no menu entry), SMS or WebAuthn factors, "remember this device", step-up re-authentication for sensitive actions, mandatory second factor for admins (phase 51 uses `requireAal2`), email change.

## 24. Phase 6: audit log read route (written, not run)

1. `GET /v1/shops/:shopId/audit?limit=<1..100, default 50>&before=<id>` returns `{ entries: AuditEntry[], next_before: string | null }`, newest first. Schemas: `auditEntrySchema` and `auditPageSchema` in `shared/src/schemas/audit.ts`.
2. Needs the `audit.read` permission, checked on the server by `requireShop`. A stranger, an unknown shop and a malformed id all get 404; a member without the permission gets 403. After the permission check, the shop id used for the query is the one from the verified membership.
3. Read only. There is no route to write, change or delete audit rows. Rows are written by backend code with `writeAudit(q, entry)` inside the transaction of the change (section 22 item on audit; docs/05 section 12): if the audit write fails, the change is rolled back.
4. An entry has: `id` (decimal string), `created_at`, `actor_type` (`user`, `ai`, `system`, `admin`), `actor_id`, `agent_run_id`, `approved_by`, `action` (dotted lowercase, for example `integration.credential.set`), `entity_type`, `entity_id`, `before`, `after` (both redacted before they were stored), `request_id`. IP address and user agent are stored but not returned by this route.
5. Invalid `limit` or `before` give 422 `validation_error`.
6. Credentials have NO API route in phase 6. The service (`backend/src/secrets/credentials.ts`) is used by later phases (integrations, 17 and 22) behind `integrations.manage`. A secret is never returned to a client and never written to a log or audit row.
7. Audit actions written so far: `integration.credential.set`, `integration.credential.revoke`, `integration.credential.rewrap` (the last one by the system actor during key rotation). Other actions (role change, refunds, suspend and so on) are written by the phases that create them.
8. No screens in phase 6 (the phase is backend only in the plan). A shop-side audit viewer is added with Settings (phase 11) or later.

## 25. Phase 7: rate limits and request hardening (written, not run)

1. Refusal: `429` problem+json with `code: "rate_limited"`, header `Retry-After` (whole seconds) and `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` (seconds). Successful answers carry the same three headers for the limit with the least left. Clients wait `Retry-After` and retry; they must not retry in a loop.
2. Limits, in request order (starting values, brief assumption 19): per IP 600 per minute (everything except `/health`, before the body is read); token failures per IP 100 per 15 minutes; per signed-in user 240 per minute; per shop 1200 per minute (members share it); creating shops 10 per hour per user; reading the audit log 30 per minute per user. The per-shop counter uses the shop id of the verified membership, never the id in the URL, so a stranger cannot use up another shop's budget.
3. A token failure is only a refused or missing token. Second-factor and email refusals (`mfa_required`, `email_not_verified`) are never counted.
4. Password sign-in, sign-up and reset are handled by Supabase, not by this API: its own limits apply there. The API cannot limit them (docs/03 section 2 item 5 is only partly covered, see docs/03 section 19).
5. Same code, other callers: `RateLimiter.check(policy, key)` serves background jobs, the AI gateway (keys per agent and per scope, `principalKey("agent", id)`, `principalKey("scope", ...)`) and provider adapters (`principalKey("provider", ...)`). Those limits are defined by the phases that add them.
6. Requests under `/v1` that carry a body must be `application/json`, otherwise `415 unsupported_media_type`. Body over 100 kB stays `413 payload_too_large`. Every `/v1` answer has `Cache-Control: no-store`.
7. Answer headers: Content-Security-Policy `default-src 'none'; frame-ancestors 'none'`, `Referrer-Policy: no-referrer`, plus Helmet defaults (nosniff, HSTS and others).
8. `/health` is never limited. Webhooks (phase 17) will get their own limits and content types; they are not under `/v1`.

## 26. Phase 9: privacy routes (written, not run)

All under `/v1/shops/:shopId/privacy`, all need `privacy.manage` (403 without it, 404 for a stranger, same as every shop route). The shop id is the one of the verified membership; bodies refuse unknown fields (no shop id from the client). Shop limit and privacy limit (60 per minute per person) apply after the membership check; export and deletion also have `privacy_request` (10 per hour per person).
1. `GET /settings` returns `{ retention_chat_days, retention_media_days, ai_memory_days, customized }`. `PUT /settings` takes all three values (closed lists in `shared/src/schemas/privacy.ts`), answers the same shape. Audited with before and after.
2. `GET /consents?customer_id=&limit=&before=` (newest first, `before` is an id) and `POST /consents` `{ customer_id, purpose, granted, channel?, text_version }` (201, audited). The customer must exist in this shop, otherwise 404 `customer_not_found`.
3. `GET /requests?limit=&before=` (newest first, `before` is a timestamp) and `GET /requests/:requestId` (404 for a malformed or foreign id).
4. `POST /export` `{ customer_id }`: creates a request, runs every registered holder's export in one transaction, answers 201 `{ request, export: { generated_at, customer_id, parts } }` with `Content-Disposition: attachment`. The data is returned once and NOT stored; the request keeps byte counts only. Over 5 MB: 413 `export_too_large` and a failed request is recorded.
5. `POST /delete-customer` `{ customer_id, confirm: true }`: creates a request, runs every holder's erase step in one transaction (all or nothing), answers 201 `{ request }` with counts per holder. A failure rolls everything back, records a failed request (code only) and answers 500 `request_failed`.
6. Errors: 404 `customer_not_found`, 409 `request_in_progress`, 413 `export_too_large`, 422 `validation_error`, 429 `rate_limited`, 500 `request_failed`.
7. Until the customers table exists (phase 19) the customer directory answers "no such customer", so consent, export and deletion routes answer 404 `customer_not_found` for every id. This is deliberate (fail closed). Settings and request history work now.
8. Audit actions: `privacy.settings.update`, `privacy.consent.record`, `privacy.export.complete`, `privacy.delete_customer.complete`, `privacy.request.failed`, `privacy.retention.run` (system).
9. Web screen: `PrivacyPanel` (retention choices and recent requests) for people with `privacy.manage`. Mobile: none, see the phase report.

## 27. Phase 10: onboarding routes (written, not run)

All under `/v1/shops/:shopId/onboarding`, all need `settings.write` (owner and admin by default; 403 without it, 404 for a stranger). Shop limit and onboarding limit (60 per minute per person) apply after the membership check. Facts about the shop (country, language, currency, status) come from the verified membership, never from the client.
1. `GET /` returns `{ status: "in_progress" | "completed", steps: [{ key, explicit, answered }], answers, defaults, completed_at }`. `answers` holds only what was saved; `defaults` is what each step starts with for THIS shop (null = nothing pre-selected). A shop that is not in onboarding answers `completed`.
2. `PUT /steps/:step` saves ONE step. The body is the answer of that step (shared package `onboardingSchemas`), strict (unknown fields refused, no shop id). 422 `validation_error` with field paths, for example a customer language the country does not offer; 404 for an unknown step name; 409 `onboarding_completed` once finished.
3. `POST /complete` finishes the wizard in one transaction: every saved answer is checked again, steps that were never answered take their default, EXCEPT the explicit steps (connecting accounts, payment details, terms and privacy), which must have a saved answer. Missing steps give 422 `onboarding_incomplete` with the step names as `errors[].path`. On success: retention saved, terms and privacy acceptance recorded, the shop becomes `active` with the chosen language and currency, audit `onboarding.complete`. Returns the final state.
4. The ten steps in order: `languages`, `currency`, `channels`*, `payments`*, `ordering`, `delivery`, `ai`, `notifications`, `retention`, `terms`* (* = explicit). The wizard collects choices only: no account number, token or password. Website chat is pre-selected; WhatsApp, Instagram and other outside accounts are never pre-selected; "decide later" is an explicit answer and cannot be combined with others; terms and privacy start unticked.
5. `POST /v1/shops` accepts an optional `Idempotency-Key` header (a UUID, one per form attempt). The same key from the same person returns the same shop; another key or no key creates a new one. A malformed key is 422. Closes brief item 23.
6. Web and mobile draw the wizard from the same data (`ONBOARDING_STEPS`, `STEP_OPTIONS`, `getOnboardingDefaults`), shown instead of the normal screens while the active shop is in `onboarding` and the person holds `settings.write`.

## 28. Phase 11: settings routes (written, not run)

Under `/v1/shops/:shopId/settings`. Shop limit and settings limit (60 per minute per person) apply after the membership check. The facts about the shop come from the verified membership.
1. `GET /` (any member, `shop.read`) returns `{ business: { name, business_country, timezone, currency, status }, languages, ordering, delivery, ai, notifications, assistant: { available: false, autonomy_level: null }, editable: { currency }, customized }`. The sections use the same shapes as the onboarding answers. Until something is saved the country defaults are shown and `customized` is false. `editable.currency` is true only while the shop is in onboarding.
2. `PATCH /` (`settings.write`) takes any of `business` (`name`, `timezone`, `currency`), `languages`, `ordering`, `delivery`, `ai`, `notifications`, at least one, strict (the business country and any shop id are refused). Checks against the shop's own country: customer languages must be offered for it, the time zone must belong to it. Answers with the whole new settings. In one transaction: basics through `private.update_shop_basics`, the language set replaced, the other sections upserted, audit `settings.update` with before and after of the sections that were sent. The first customer language becomes the shop's default language.
3. Errors: 422 `validation_error` (paths like `languages.customer_languages`), 409 `currency_locked` (currency sent for an active shop), 409 `shop_not_active` (suspended or closed shop), 403 without `settings.write`, 404 for a stranger.
4. Web and mobile: a settings panel (business, languages, orders, delivery, AI, notifications, plus the reserved assistant autonomy slot) for people with `settings.write`, shown when the shop is no longer in onboarding. It reuses the wizard's field components, so the wizard and Settings cannot disagree.
5. Not in this phase: team invites, roles and ownership transfer (see the brief, item 24 proposal), changing the business country, changing the currency of an active shop, retention (privacy panel), AI instructions and rules.

## 29. Phase 12: dashboard routes and navigation (written, not run)

No API change. This section fixes the shape of the merchant apps.
1. Web routes: `/` is the start page (sign in, sign up); a signed-in person is sent to `/dashboard`. Everything under `/dashboard` is drawn only after the server's access check (second factor, verified email) and needs a signed-in person (signed-out visitors go to `/`). Pages: `/dashboard` (home: the shop list), `/dashboard/settings`, `/dashboard/privacy`, `/dashboard/account` (account, second factor, language).
2. One navigation list for web and mobile: `NAV_ITEMS` in `shared/src/navigation/nav.ts` (home, conversations, orders, products, customers, payments, team, settings, privacy, account). A place shows in the menu only when it is `available` (built), exists on that platform, and the person holds its permission. While the shop is in the setup wizard only home and account show, and the wizard replaces the page. A typed address for a place the person may not use goes back to home. The menu is a convenience; the server checks every permission again.
3. Each later phase adds its screen and flips its line to `available: true`; guard tests fail if a menu entry has no web page or no mobile case, and if a page exists for a place that is not available yet.
4. Right to left: layout uses `start` and `end` only. A test (`shared/src/rtl.guard.test.ts`) reads the web and mobile source and fails on physical `left` and `right` (Tailwind classes and React Native style props); a line that truly needs one carries the marker `rtl-ok` and a reason. Web sets `<html lang dir>` from the chosen language; mobile uses the `direction` style (brief item 16).
5. Mobile: a header with the shop name, the screen, and a bar of places at the bottom, from the same list. The current place is plain state, not a router.
6. Accessibility basics on web: skip link, `nav` landmark with a label, `aria-current` on the current place, a drawer button with `aria-expanded`, Escape closes the drawer and returns focus. Mobile: tab roles and selected state.

## 30. Phase 13: catalog routes (written, not run)

1. Shop routes under `/v1/shops/:shopId/products` (rate policy `catalog`, 120 per minute per person): `GET /` (catalog.read; `status`, `category_key`, `q`, `limit` up to 100, `offset`), `POST /` (catalog.write; creates a product with 1 to 20 variants, answers 201), `GET /:productId`, `PATCH /:productId` (name, description, category while draft, attributes, status), `POST /:productId/variants` (201), `PATCH /:productId/variants/:variantId` (name, SKU, price, unit, step, minimum, tracking, attributes, status). Every change answers the whole product. A write is audited (`product.create`, `product.update`, `product.variant.add`, `product.variant.update`) in the same transaction.
2. Reference routes under `/v1/catalog` (signed in, no shop): `GET /units`, `GET /categories` (`q`, `parent_key`, paging), `GET /categories/:categoryKey` (with all attribute definitions, own and inherited). Screens draw their fields from these answers, so a new category needs no screen or API change.
3. Bodies are strict: a shop id, a currency or an unknown field gives 422. The currency in every answer comes from the shop. Prices are integers in minor units of that currency.
4. Runtime validation: attributes are checked against the category definitions (`validateAttributes`, shared): unknown keys are refused; required attributes are enforced when the product is active, not for drafts; unit rules (whole numbers for pieces, the minimum is a multiple of the step).
5. Stable error codes: `product_not_found`, `variant_not_found`, `category_not_found` (404); `sku_taken`, `product_limit` (5000 open products), `variant_limit` (100), `last_variant`, `no_active_variant`, `category_locked`, `product_archived` (409); `validation_error` (422) with paths such as `variants.0.attributes.size`.
6. Not in this phase: images, stock, discounts and compare-at prices, tax, product import, customer-facing catalog reads, merchant-defined categories or attributes, courier or shipment routes.

## 31. Logistics services, contracts and lifecycles (phase 40A written, 39 and 40 design)

1. Layers: backend services own logistics decisions (`backend/src/logistics`); one adapter per courier hides the provider format (`backend/src/couriers`); the AI exception agent (40B) only handles exceptions. The core never imports a provider format.
2. Built in 40A (code written, no HTTP route yet): `compare` (reads shop data, asks providers that can quote outside any database transaction with their own timeout, falls back to the rate card, applies the policy, scores price, ETA and reliability with the merchant's weights, stores quotes and one selection record), `getUsableQuote` (expired, used and superseded quotes are refused with `quote_expired`, `quote_used`, `quote_superseded`), policy read and update (weights add up to 100, audited as `delivery_policy.update`). Selection is deterministic: same input, same answer; ties go to lower priority number, then lower fee, then key.
3. Booking recovery rules (pure code, 40A): a timeout is not a failure. After an uncertain outcome the system asks the provider for our reference (`booking_lookup`), or retries with the same reference when the provider recognises it, or holds for a person. It never books again or switches provider while the outcome is uncertain. Only a definite "not accepted" or a successful lookup that says "not found" allows a new attempt or an alternative provider, and only inside the merchant's attempt limit and `allow_alternative_provider`.
4. Adapter contract additions: `QuoteRequest` (coarse), `findShipmentByReference`, capability flags `booking_lookup` and `idempotent_booking`. Status vocabulary and the status machine are unchanged (section 30 of phase 13).
5. Order and delivery stay separate: the order lifecycle is phase 34; the delivery lifecycle is requested, assigned, picked_up, in_transit, delivered, failed, returned, cancelled. They talk only through typed events: `delivery.requested`, `delivery.booked`, `delivery.status_changed`, `delivery.failed`, `delivery.delivered`; the order service reacts, it never reads provider statuses. (Design; built in 39 and 40.)
6. Routes and screens for courier settings, rates, policy and quotes arrive with phases 39 and 40. A route needs the delivery permissions: `delivery.read` to read, `integrations.manage` for settings, rates and policy, `delivery.assign` to dispatch.
7. Provider data (serviceability, rate cards, status maps) is entered as rows and is not verified; no named provider exists in code or seeds.

## 32. Phase 14: bulk product import (written, not run)

1. One route, `POST /v1/shops/:shopId/products/import` (catalog.write, rate policy `catalog_import`: 30 per minute per person). Only the web app uses it (large file import is an agreed exception to "web and mobile"; mobile does not import).
2. The browser reads the file (CSV by `parseCsv`, Excel by the `read-excel-file` library, first sheet), turns it into text cells and sends batches of up to 500 rows (about 600 KB). The server never parses a file, so there is no upload of binary data, no zip or XML parsing on the server. This route alone accepts a body up to 1 MB; every other route keeps the 100 KB limit.
3. Request: `import_id` (uuid, one per file), `batch_no` (1 to 1000), `dry_run` (true checks only), `source`, optional `file_name`, optional `category_key` (default `general`), optional `status` (`active` default, or `draft`), `rows` (each `{ row, cells }`; `row` is the record number in the file, 2 for the first data row; cells are text keyed by lower case column name). Unknown fields are refused (422).
4. Columns: fixed `product_name`, `description`, `variant_name`, `sku`, `price`, `unit`, `quantity_step`, `min_quantity`; every other column must be an attribute key of the chosen category (product level or variant level as the category defines it). Friendly English header names map to the fixed columns (name, product, title, variant, option, step, min). Prices are whole currency units of the SHOP currency ("250" or "250.50").
5. One row is one variant. Rows with the same product name (case, accents of spacing ignored) in a batch are one product (at most 20 variants). Product level values come from the first row; a later row may repeat but not change them. The web client puts all rows of one product into one batch.
6. Checking: every product is checked with the same rules as creating a product by hand (unit and quantity rules, attribute types and required attributes for `active` products, SKU format). A product with any problem is rejected as a whole; the other products of the batch are imported. SKUs already in the shop (any case) reject their product; so does a SKU used twice in the batch and the shop's product limit (5000). Problems carry row, column, a stable code and a message that never repeats a cell value. At most 100 problems are kept per batch (flag `errors_truncated`).
7. Answer (200 for check, import and replay): `import_id`, `batch_no`, `dry_run`, `replayed`, `totals` (`rows_received`, `products_accepted`, `variants_accepted`, `products_rejected`, `rows_rejected`), `errors`, `products` (at most 200, outcome `created`, `would_create` or `rejected`, product id when created; empty for a replayed batch).
8. Idempotency: an import (not a check) first looks for a record of the same `(import_id, batch_no)`; if there is one the stored totals and problems are returned with `replayed: true` and nothing is created. After a failed request the browser sends the same batch again. Error `import_batch_in_progress` (409) means the same batch is being imported right now.
9. Atomic: the products of a batch and its record are one transaction, with one audit entry `product.import` (counts only).
10. Not built: updating existing products by SKU (import only creates), importing images or stock, an import history screen or `GET` route, mobile import, background (very large) imports, Urdu column names.

## 33. Phase 15: inventory (written, not run)

Mounted at `/v1/shops/:shopId/inventory`. Rate policy: the `catalog` policy is reused.
| Method and path | Permission | Meaning |
|---|---|---|
| `GET /` | `inventory.read` | Active variants with stock: `q` (name or SKU), `out_of_stock`, `limit` (1 to 100, default 50), `offset`. A variant nobody counted shows `counted: false` and zero. |
| `GET /:variantId/movements` | `inventory.read` | The ledger of one variant, newest first. 404 for a variant of another shop or an unknown id. |
| `POST /adjustments` | `inventory.adjust` | Body `{ variant_id, idempotency_key (uuid), reason: restock or adjustment, note?, change: { mode: "set", quantity } or { mode: "change", delta } }`. Answers `{ item, replayed }`. The same key again answers `replayed: true` and changes nothing. |
Errors: 409 `negative_stock`, 409 `below_reserved` (orders hold more), 409 `variant_archived`, 409 `idempotency_key_reused` (the key belongs to another variant), 422 `fraction_not_allowed`, 422 `restock_must_add`, 404 `variant_not_found`.
Reservations, releases and sales have NO route. They are service functions (`backend/src/modules/inventory/stock.ts`) called inside the order transaction (phase 35), by dispatch (39) and by the expiry job (18). `reserve` throws `StockShortError` (lists every short line) and the caller's transaction must roll back.

## 34. Phase 16: public catalog link page (written, not run)

Two doors. Rate policy for the public one: new `public_catalog` (120 per minute per client IP, on top of the global per-IP limit). The merchant routes reuse `catalog`.

**Public, no sign-in. Mounted before the signed-in router (`/v1/public/catalog`).**
| Method and path | Meaning |
|---|---|
| `GET /:slug` | The offered products of the shop behind the slug. Query: `category` (key), `limit` (1 to 48, default 24), `offset` (0 to 10000). Unknown parameters are refused (422). Answer: `{ shop: { name, slug, currency, language }, categories: [{ key, label }], products: [{ id, name, description, category_key, category_label, variants: [{ id, name, price_minor, unit_code, unit_name, quantity_step, min_quantity, in_stock }] }], total, limit, offset }`. |
Rules: an unknown slug, a page that is off, a suspended or unfinished shop and a malformed slug all answer the same `404 not_found` (same body). A bad query answers 422 for every slug alike. The answer is parsed through an allow list schema, so no shop id, SKU, stock count, author or status can appear. A token or `X-Shop-Id` header is ignored. Answers stay `no-store` at the API; the page does not cache.

**Merchant, `/v1/shops/:shopId/catalog-page`.**
| Method and path | Permission | Meaning |
|---|---|---|
| `GET /` | `catalog.read` | `{ enabled, slug, can_enable }`. `can_enable` is false until the shop is active. |
| `PUT /` | `catalog.write` | Body `{ enabled }` (strict). Full replacement, so repeating it is harmless. 409 `shop_not_active` when turning on a shop that is not active. Audit `catalog_page.enable` or `catalog_page.disable`, written only when the value changed. |

Web page `/c/:slug` (client side fetch, language of the shop, visitor may switch language) and `/dashboard/catalog` (switch, link, copy). Mobile: none in this phase (written exception, brief item 136).

## 35. Phase 17: webhook ingestion framework (written, not run)

Backend only. No provider is registered: every provider fact (header names, id fields, retry behaviour) is verified when its adapter is built (brief item 348). The registry is empty in production; tests use made-up providers.

**Routes (not under `/v1`, mounted before the global per-IP limit and before every JSON parser).**
| Method and path | Meaning |
|---|---|
| `POST /webhooks/:provider` | Provider event. Body read RAW (1 MiB hard cap, smaller per provider). Answers `200 {"received":true}` only after the event is stored; duplicates and unresolved events also answer 200. |
| `GET /webhooks/:provider` | Verification challenge, only for a provider that defines one; otherwise 404. |

**Handler steps (webhooks/service.ts), identical for every provider.**
1. Unknown provider: 404 (same as a path that does not exist). Body over the provider's limit: 413.
2. Verify authenticity on the raw bytes: HMAC (sha256 or sha512; hex or base64; optional prefix; signed body or `timestamp.body`) with constant time compare, repeated or oversized headers refused, several secrets tried for rotation, replay window checked only after the signature is valid. A provider with another scheme supplies `verify`.
3. Secret scope `app` (one secret for all shops, from `WEBHOOK_SECRET_<PROVIDER KEY IN CAPITALS>`, comma separated for rotation, each at least 16 characters): verify first, then find the shop. Secret scope `account` (each shop has its own secret): the claimed account id picks the secret; an unknown, shared, missing or secretless account is the same 401 as a bad signature; a signed body that names another account is refused. Reading account secrets from the credential store is wired by the first adapter that needs it (until then: refuse).
4. Only after verification: `parse` (400 `invalid_payload` and a loud log if unreadable; nothing stored).
5. Find the shop from the provider account id (`private.resolve_integration_account`). Not exactly one connected account: store unresolved.
6. `private.accept_webhook_event`: one short job transaction, no outside call inside it. Dedupe key is the provider's event id; without one, `body:<sha256 of the exact bytes>`. For a provider with a secret per account the framework puts the account id in front of the provider's event id (one shop can never take another shop's key). For a provider with one app secret the adapter must return an id that is unique across all its accounts.
7. 200.

**Refusals.** Bad signature, missing signature or timestamp, stale timestamp, no secret, unknown account: all `401 invalid_signature`, same body. The reason goes to the log only (provider key and reason; never the body, a header or a secret). Nothing is stored.

**Limits.** `webhookFailures`: 60 refused requests per 15 minutes per sender address, checked before the body is read; only refusals (401, 404) are counted. `webhook`: 6000 per minute per sender address as an overload backstop. Both fail open when the limiter store fails. The global per-IP limit does not apply to `/webhooks`.

**Provider contract (webhooks/provider.ts).** `key`, `secretScope`, `scheme`, `maxBodyBytes`, `peekAccount` (account scope), `parse`, optional `challenge`. Registration checks the contract at start (no sha1, a timestamp must be part of the signed text, tolerance 30 to 3600 seconds, body limit at most 1 MiB).

**Processing side (webhooks/inbox.ts, no route).** `claim`, `complete`, `fail` (backoff 15 s doubling to 6 h plus up to 20% jitter, dead after 10 attempts or at once when permanent), `purgePayloads(90)`. The worker of phase 18 calls these.

## 36. Phase 18: worker, outbox dispatch and jobs (written, not run)

1. **Two services, one code base.** The API (`pnpm start`) never loads pg-boss. The worker (`pnpm start:worker`, entry `src/worker.ts`) runs the dispatcher, the queue workers and the cron schedules and serves no HTTP. It needs `WORKER_DATABASE_URL` (role `app_worker`, direct connection) and refuses a role that skips row level security.
2. **Rows are the source of truth.** Outbox rows and webhook events keep their own lease, attempts, backoff and `dead` state. The dispatcher leases due rows and sends ONE pg-boss job per row with the data `{ eventId, shopId }`. pg-boss runs each job once (`retryLimit 0`); a failed row is leased again later by the dispatcher. Reason (one owner of retries): if both the row and the queue retried, attempts would multiply. Deviation from section 6 item 2, which let pg-boss retry; the rest of section 6 holds.
3. **Handlers.** A handler is registered per outbox event type (`createOutboxHandlerRegistry`) or per webhook provider key. The registries are empty in this phase; later phases add entries (an unknown event type is failed with backoff, never dropped, so a rolling deploy loses nothing). A handler gets a context: `shopId` (fixed by the leased row), `inTx` (a short transaction of that shop), `outbox.enqueue` (a follow-up event in the same transaction as its cause), `signal` (shutdown or timeout) and a logger. Shape: read in `inTx`, call the outside service, write the result in a second `inTx`. Never an outside call inside a transaction. Every effect idempotent (section 7).
4. **Errors.** `PermanentJobError`: dead at once. `RetryLaterError(message, seconds)`: retry after that wait. Anything else: transient, retried with the policy of the event type (default 8 attempts, 15 s doubling up to 1 hour; a policy may use up to 10 attempts). Error text is scrubbed (e-mail addresses, long digit runs) and capped before it is stored or logged.
5. **Per scope concurrency and ordering.** At most 3 rows of one shop in flight (dispatcher option, SQL cap), round robin across shops. Rows with the same thread key of one shop never run together. Each queue also has a local worker count (outbox 8, webhook 8, `agent.run` 4). Backpressure: no new rows are leased while 200 or more jobs wait. Limits are per worker process for the local counts; the shop and thread rules are enforced by the database and hold across any number of workers.
6. **`agent.run`.** An outbox event type with its own queue (AI work has its own concurrency). `enqueueAgentRun` writes it inside the transaction that creates the run record: key `agent_run:<runId>`, thread key `agent:<thread>`, payload `agentId`, `runId`, `trigger`. The handler arrives with phase 33A. The emergency switch (`AI_DISABLED_SCOPES` containing `all` or `shops`) leaves these rows pending. Platform agents (no shop) are not supported by the outbox and get their own path in phase 33D.
7. **Scheduled jobs** (cron in UTC, kept once by pg-boss): `maintenance.stock_expire` every minute (gives back holds whose timer ran out, shop by shop), `stock_drift` 02:30 (reports drift, changes nothing), `purge_webhook_payloads` 03:15 (90 days), `purge_outbox` 03:20 (30 days), `purge_request_keys` 03:25 (7 days), `rewrap_credentials` 03:40 (old master key versions), `queue_stats` every 5 minutes (one log line; an error line when any dead letter exists, the hook for the alert of docs/03 section 9). A scheduled job has no retry of its own: the next tick tries again.
8. **Dead letters.** `DeadLetterService` lists, replays and gives statistics across shops. No HTTP route exists. The admin phases (51, 52) put it behind staff sign-in with a second factor and MUST audit every replay.
9. **Shutdown.** On SIGTERM the dispatcher stops, running jobs get 25 seconds, unfinished rows keep their lease and run again. A job aborted by shutdown fails its row with a 5 second wait.

## 37. Phase 19A: customers, conversations, inbox (written, not run)

All routes are under `/v1/shops/:shopId`, signed in, shop from the verified membership, strict bodies (a shop id in a body is refused), problem+json errors. An id of another shop answers the same 404 as an unknown one.

| Method and path | Permission | Notes |
|---|---|---|
| GET `/customers` | conversations.read | `q` (name, e-mail or stored E.164 number), `limit`, `offset` |
| POST `/customers` | messages.send | name, phone (typed as a person types it, normalized with the shop's country), e-mail, language; at least one of name, phone, e-mail. 409 `phone_in_use`, 422 `invalid_phone` |
| GET `/customers/:customerId` | conversations.read | customer, addresses, identities (no external id), conversation ids |
| PATCH `/customers/:customerId` | messages.send | `null` clears a field; 422 `customer_needs_contact` if nothing would be left; 409 `customer_anonymized` |
| POST `/customers/:customerId/addresses` | messages.send | first address becomes default; 409 `address_limit` at 10 |
| PATCH / DELETE `/customers/:customerId/addresses/:addressId` | messages.send | making an address default turns the old default off |
| GET `/conversations` | conversations.read | filters `status`, `assigned_membership_id`, `unassigned`, `unread`, `q`; newest message first; each item has the customer name, phone and a 120 character preview |
| GET `/conversations/:conversationId` | conversations.read | one item as above |
| GET `/conversations/:conversationId/messages` | conversations.read | newest first; `before` (message id) and `limit`; answer has `next_before` |
| POST `/conversations/:conversationId/messages` | messages.send | `{ text, idempotency_key }`. Stored `queued`, 201; the same key again answers the same message with 200 and `replayed: true`. Marks the thread read, sets `ai_mode` to `human` if it was `on`, opens a closed or pending thread. Nothing is sent: delivery belongs to the channel adapters |
| PATCH `/conversations/:conversationId` | messages.send | `status`, `ai_mode`, `assigned_membership_id` (`"me"`, a member id or `null`). Giving a conversation to ANOTHER member, or taking it from another, also needs conversations.assign (403 `forbidden`); the assignee must be an active member who may read conversations (422 `assignee_not_allowed`) |
| POST `/conversations/:conversationId/read` | conversations.read | unread count to zero |

There is no route to delete a customer or a message: erasure goes through `/privacy`. Rate policies `customers` (120 per minute) and `conversations` (240 per minute), per person, after the membership check.

**Inbound door (no route).** `createInboundService(...).recordInbound(shopId, input)` is the only way a customer's message enters. Callers: the channel adapters of phases 21 and 22, from a webhook job. One transaction as the job role: find or create customer and identity (a known phone number joins the customer that has it), find or create the one conversation, ignore a message whose external id is stored (`duplicate`), store the media row and the message, link the provider event (`webhookEventId`) to the customer, all or nothing. Limits first, before any database work: per customer (key = hash of shop, channel and the channel's id) a soft limit (20 per minute: stored, `throttled`, `aiAllowed` false) and a hard limit (600 per hour: `dropped`, nothing stored, the adapter still answers its provider). A race on a new person ends in a unique index error and the transaction is repeated (up to 3 attempts). It does not start the AI: when the result says `aiAllowed` the adapter calls `enqueueAgentRun` (handler: phase 33A).

**Jobs.** New scheduled queue `maintenance.retention` (03:50 UTC, platform scope): runs `runRetentionSweep` with the registered targets `chat_messages` (messages older than the shop's chat retention, then empty old conversations) and `chat_media` (media older than the media retention is marked `pending_delete`, transcript blanked). The catalog now has 11 queues.

**Privacy.** `pgCustomerDirectory` replaces the fail-closed directory: export and deletion requests now work for real customers of the shop.

## 38. Phase 19B: client side of the inbox and customers (written, not run)

`ApiClient` gained `delete(path, schema)`; an answer with no body (204) reaches the schema as `null`, so `deleteCustomerAddress` passes `z.null()`. Endpoint functions in `shared/src/api/endpoints.ts` mirror section 37 one to one (`listCustomers`, `getCustomer`, `createCustomer`, `updateCustomer`, `addCustomerAddress`, `updateCustomerAddress`, `deleteCustomerAddress`, `listConversations`, `getConversation`, `listConversationMessages`, `sendConversationMessage`, `updateConversation`, `markConversationRead`). Only the query keys that are set are sent; ids are URL encoded.

Hooks (`@chatdukan/shared/hooks`): `useCustomers`, `useCustomer`, `useCreateCustomer`, `useUpdateCustomer`, `useAddAddress`, `useUpdateAddress`, `useDeleteAddress`, `useConversations`, `useConversation`, `useConversationMessages`, `useSendMessage`, `useUpdateConversation`, `useMarkRead`. Query keys start with `["me", userId, "shops", shopId, "customers" | "conversations"]`, so switching person or shop never shows another shop's data. A customer change reloads customers AND the inbox (names and numbers show there); a reply or status change reloads the whole conversations tree. Inbox, one conversation and the newest page of a thread refresh every `INBOX_REFRESH_MS` (15 seconds); older pages do not.

Form helpers (`shared/src/inbox/form.ts`): `replyToRequest`, `customerDraftToCreate`, `customerDraftToUpdate` (only changed fields, `null` clears), `addressDraftToRequest`, titles, `canAssignOthers`. They return `{ ok: false, field }` and never throw; the server checks everything again.

Web: `/dashboard/conversations` and `/dashboard/customers`, shown to people with `conversations.read`; writing controls need `messages.send`. A reply uses one idempotency key per press (kept when the request fails, renewed when it succeeds). The two screens link to each other with the URL hash.

Mobile (phase 19C): `mobile/src/components/conversations-panel.tsx` and `customers-panel.tsx` use the same hooks and form helpers, the same permission rules (`conversations.read` to see, `messages.send` to write) and the same strings as the web panels. Status, AI mode and the country of an address are rows of tappable options instead of dropdowns. The two screens link through state held by `mobile-shell.tsx` (place and id), not through a URL. Both show outside text as plain `Text` and never open it as a link.

## 39. Live signals (phase 20)

No new API route. Clients (web and mobile) join the private Realtime channel `shop:<shop id>:inbox` with the signed-in person's token and receive broadcasts named `changed` with the payload `{"kind": "message" | "conversation" | "customer", "id": "<uuid>"}` (the conversation id for `message`). A signal is a hint: the client invalidates its conversation or customer queries (after 300 ms, joining signals that arrive together) and the API serves the data under its normal permission checks. A client never trusts a signal's content, treats an unreadable signal as "refresh everything", and refreshes everything again after each reconnect. While the channel is connected the slow safety poll is 60 seconds, otherwise 15 seconds. The channel is refused to anyone without `conversations.read` in that shop. Shared code: `shared/src/realtime/` and the hooks `RealtimeProvider` and `useInboxRealtime`; the Supabase connection lives only in `frontend/lib/realtime.ts` and `mobile/src/realtime.ts`.

## 40. Website chat widget (phase 21)

Merchant: `GET` and `PUT /v1/shops/:shopId/web-chat`, both `integrations.manage`. Body of `PUT`: `{ "enabled": boolean }` (strict, full replacement). Answer: `{ enabled, slug, can_enable }`. Turning on needs an active shop (409 `shop_not_active`). A real change writes the audit actions `web_chat.enable` and `web_chat.disable`.

Public (no sign-in, mounted before the signed-in router, scope `public_chat`), under `/v1/public/chat/:slug`:

| Route | Limit | What it does |
|---|---|---|
| `GET /config` | `publicWebChat` | `{ shop: { name, language } }` |
| `POST /session` | `publicWebChat` | `{ token }`: a signed visitor token bound to this shop; nothing is stored |
| `POST /messages` | `publicWebChatSend` | body `{ text (1 to 2000), client_message_id (uuid), name? (1 to 40) }` (strict); header `Authorization: Bearer <visitor token>`; answer `{ id, duplicate }` |
| `GET /messages` | `publicWebChat` | `{ messages: [{ id, from: "visitor" or "shop", text, created_at }] }`, newest 50, oldest first, plain text only; the first read that returns a reply marks it delivered |

Rules: an unknown, malformed or off slug, a suspended shop and a shop in setup are one identical 404. A missing, forged or other shop's token is 401 `invalid_session`. The body is checked before the shop is looked up. Sending is also capped per shop (`webChatShop`) and by the per customer limits of the shared inbound door (429 `rate_limited`). The visitor token is `v1.<visitor id>.<HMAC-SHA256 over shop id and visitor id>`, signed with `WEB_CHAT_TOKEN_SECRET`; a client keeps it in the chat window's own storage and sends the same `client_message_id` on a retry.

Web: the merchant pastes `<script src="<web origin>/widget.js" data-shop="<slug>" defer></script>`. The script adds a button and an iframe to `<web origin>/widget/<slug>`; the chat window talks to the API itself, and the merchant's page never sees the token or the chat. Only `/widget/` may be framed (`frame-ancestors *`); every other page keeps `X-Frame-Options: DENY`.

## 41. WhatsApp, receive side (phase 22A, written, not run)
1. Address: `GET` and `POST /webhooks/whatsapp` (the framework of section 35). One Meta app for every shop, so ONE app secret: `WEBHOOK_SECRET_WHATSAPP` (secretScope `app`). The GET handshake uses `WHATSAPP_VERIFY_TOKEN`.
2. Signature: header `x-hub-signature-256`, `sha256=` plus HMAC-SHA256 hex of the raw body. No signed timestamp: a replay is harmless because an identical body is a duplicate in the inbox and a message id is stored once.
3. The shop comes from `metadata.phone_number_id` = `integration_accounts.external_account_id` of a `whatsapp` account. A body with more than one number is stored unresolved. A shop connects its number in phase 22B; until then events are stored unresolved and no message appears.
4. Processing (worker, provider handler `whatsapp`): each message goes through `recordInbound` with channel `whatsapp`, the sender's id (digits) as external id, the profile name as handle, `+<digits>` as the proven phone. Text, a button or list choice (its title), a caption, or a marker (`[image]`, `[audio]`, `[location]` ...) is stored. The file itself is NOT downloaded yet (needs the access token, phase 22B). Reactions and system notices are skipped. Status events are ignored (nothing is sent yet).
5. The 24 hour window: `whatsAppWindow(last_inbound_at)` in `shared/src/whatsapp/window.ts` (free-form replies allowed for 24 hours after the customer's last message, then templates only). Used by the send side in 22B.

## 42. WhatsApp, connecting a number (phase 22B, written, not run)
1. `GET /v1/shops/:shopId/whatsapp` (permission integrations.manage): `{ configured, signup: { app_id, config_id, graph_version } | null, accounts: [{ id, status, phone, name, last_error }] }`. `configured` is true only when `META_APP_ID`, `META_EMBEDDED_SIGNUP_CONFIG_ID`, `META_GRAPH_VERSION`, the app secret `WEBHOOK_SECRET_WHATSAPP` and the secrets keys are all set.
2. `POST /v1/shops/:shopId/whatsapp/connect` (integrations.manage), strict body `{ code, waba_id, phone_number_id }`: the browser's Embedded Signup result. Order on the server: exchange the code for a token (outside call), ask Meta which numbers the token reaches and require the sent number among them, one short transaction for the account row (pending) and an audit row, store the token encrypted (credential store, audited), subscribe the app to the account (outside call), one short transaction to set connected and audit. A failure after the account exists leaves it in `error` with the code `subscribe_failed`; pressing connect again repairs the same row.
3. Errors: 503 `whatsapp_not_configured`, 422 `whatsapp_rejected` (Meta said no), 422 `whatsapp_number_not_found`, 502 `whatsapp_unavailable`, 409 `whatsapp_number_taken` (another shop has the number; migration 20).
4. The token is never returned, logged or audited. Audit actions: `whatsapp.connect_started`, `whatsapp.connect`; the credential store writes `integration.credential.set`.
5. Migration 20: a partial unique index, one live WhatsApp number per shop at a time (states pending, connected, error). A disabled or revoked account frees the number.
6. Disconnect, a second number's choice and phone registration (the `register` call) are NOT built (brief item 210).

## 43. WhatsApp, sending (phase 22C, written, not run)
1. A merchant reply (`POST .../conversations/:id/messages`) in a conversation whose channel is `whatsapp` writes, in the SAME transaction as the message, one outbox event `whatsapp.send` with payload `{ messageId }` (idempotency key `whatsapp.send:<messageId>`, thread key `conv:<conversationId>`). The text is never in the event. A reply on any other channel writes no event.
2. The worker handler (`modules/whatsapp/send.ts`, queue `outbox.deliver`, 5 attempts, 15 s doubling up to 10 minutes) reads the message, then: only text is sent (else `failed` / `unsupported_content`); the 24 hour window must be open (`shared/src/whatsapp/window.ts`; else `failed` / `window_closed`, a template is needed, phase 22D); the conversation's account must be `connected` (else `not_connected`) and its token must exist (else `no_credential`); then ONE call `POST /{phone_number_id}/messages` outside any transaction. Meta says no (a 4xx other than 429): `failed` / `rejected`, final. Not reachable, 429 or 5xx: the event is tried again. Success: the id Meta gave is stored in `messages.external_message_id` and the message becomes `sent`.
3. Reports: status events from Meta (`sent`, `delivered`, `read`, `failed`) are matched by that id (inside the shop of the event) and move the message forward only; an older, repeated or unknown report changes nothing. A `failed` report stores `meta_<code>` (digits of Meta's error code) as `failed_reason`.
4. Migration 21: the worker (not the API) may set `external_message_id` once, on an outgoing message (guard trigger); index `messages_by_external_id`.
5. Without the Meta app settings or the secrets keys the worker registers no sender: replies stay `queued` and the event waits in the outbox (nothing is lost).
6. Known gaps: brief items 213 to 215.

## 44. WhatsApp, templates (phase 22D, written, not run)
1. Table `whatsapp_templates` (migration 22): per connected number, `name` (small letters, digits, `_`), `language_code` (`en`, `ur`, `en_US`), `category` (utility, marketing, authentication), `body` with `{{1}}`, `{{2}}` placeholders, `status` (pending, approved, rejected, paused, disabled), `rejected_reason`, `external_id` (Meta's id). The API role may read, insert and update; the worker may read; nobody may delete. `messages` gets `template_id` and `template_params` (both or neither).
2. `GET /v1/shops/:shopId/whatsapp/templates`, `POST .../templates` (201), `POST .../templates/sync` (integrations.manage). Create body: `{ name, language_code, category, body, examples[] }`, one example per placeholder (strict). The server checks that the shop has a connected number, that the name and language are new, sends the template to Meta (outside any transaction), stores it with Meta's first status (normally `pending`) and audits labels only (`whatsapp.template_create`). `sync` reads Meta's list and updates the status of templates we already have; templates made elsewhere are ignored. An unknown Meta status word stays `pending`, never `approved`.
3. `POST /v1/shops/:shopId/whatsapp/conversations/:conversationId/template` (messages.send), body `{ template_id, params[], idempotency_key }`: only in a WhatsApp conversation, only an `approved` template of the SAME number, exactly as many values as placeholders. The message is stored with `content_type = template`, the FILLED text, `template_id` and `template_params`, status `queued`, and the same outbox event `whatsapp.send` as a text reply (same transaction, id only). A repeat of the key answers with the stored message and writes no second event.
4. The worker (`send.ts`) sends a template at any time (no 24 hour check): it must still be `approved` (else `failed` / `template_not_approved`) and then calls Meta's template send with the values. Text still needs the open window.
5. Errors: 409 `whatsapp_not_connected`, `whatsapp_template_exists`, `whatsapp_template_not_approved`, `whatsapp_template_other_number`, `whatsapp_template_wrong_channel`; 404 `whatsapp_template_not_found`; 422 `validation_error` (placeholders or example count), `whatsapp_rejected`; 502 `whatsapp_unavailable`; 503 `whatsapp_not_configured`.
6. Not built: the template picker in the inbox screen (web and mobile), Meta's webhook for template status, template buttons, headers, footers and media, editing or deleting a template: brief items 216 to 220.

## 45. WhatsApp, template picker and failure reasons (phase 22E, written, not run)
1. `GET /v1/shops/:shopId/whatsapp/templates/approved` (messages.send): the shop's templates whose status is `approved`, same body as the owner list. Needed because the owner list needs integrations.manage and a staff member who may reply must not need it.
2. Both inbox screens show a template picker INSTEAD of the text box when the conversation is on WhatsApp and `last_inbound_at` is older than 24 hours (or missing). The person chooses a template, fills one value per `{{n}}`, sees the filled text and sends with `POST .../whatsapp/conversations/:conversationId/template` (phase 22D). One idempotency key per press, kept after a failure, renewed after success or a new choice. The server still checks everything (approved, same number, number of values).
3. `messages.failed_reason` codes and their sentences (`conversations.failed.*`): `window_closed`, `not_connected`, `no_credential`, `rejected`, `template_not_approved`, `unsupported_content`, `meta_<digits>` (Meta's own number shown), `meta_error`. Meta's error 131047 is shown as `window_closed` (unverified). Anything else gives a plain "not delivered" sentence; no code text is ever built into a translation key.
4. No migration, no new table, no new job. Not built: media download (22F), refreshing template status for staff (item 223), a webhook for template status (item 217).
