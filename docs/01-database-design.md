# 01 Database design

Status: design only. No SQL has been written or run. Real DDL is written in later phases as Supabase CLI migrations.
Database: Supabase PostgreSQL. Rules from PROJECT-BRIEF.md sections 3, 4, 5 apply.

## 1. Conventions

1. IDs: `uuid` primary keys (`gen_random_uuid()`). Human-facing order numbers are separate (see `shop_counters`).
2. Time: every timestamp is `timestamptz` stored in UTC. Each shop has an IANA timezone (`shops.timezone`); formatting happens in the app, never by storing local times.
3. Money: `amount_minor bigint` plus `currency char(3)` referencing `currencies`. `currencies.minor_unit` says how many decimals (0, 2, 3). No floats, no `numeric` rounding surprises. Every money column sits next to its currency column, and a CHECK keeps them in the same row.
4. Tenant ownership: every tenant table has `shop_id uuid not null references shops(id)`.
5. Tenant-consistent foreign keys: each tenant parent table has `unique (shop_id, id)`. Children reference the pair, for example `foreign key (shop_id, order_id) references orders (shop_id, id)`. This makes it impossible for a row of shop A to point at a row of shop B.
6. Reference data (countries, languages, currencies, channels, providers) lives in tables, not enums. Stable internal states (order status, payment status) use `text` with a CHECK constraint (easy to extend with a migration, unlike Postgres enums).
7. Provider-specific extras go in `jsonb` columns named `extra` or `capabilities`. No per-country or per-provider tables.
8. Append-only tables (events, ledgers, audit): `UPDATE` and `DELETE` are revoked from every application role.
9. Optimistic concurrency: mutable core rows (`orders`, `payments`, `deliveries`, `subscriptions`) carry `version int not null default 1`; updates use `where version = $expected`.
10. `updated_at` is maintained by a trigger. `created_at` defaults to `now()`.

## 2. Schemas and access

| Schema | Content | Client access |
|---|---|---|
| `public` | tenant tables that members may read (for Realtime and lists) | RLS, SELECT only for members; no client writes |
| `private` | secrets, webhook inbox, outbox, admin and billing internals | none (no grants to `anon`, `authenticated`) |
| `pgboss` | queue tables managed by pg-boss | none |
| `auth`, `storage` | Supabase managed | per Supabase, plus our storage policies |

Database roles (details in doc 03): `app_api` (API server), `app_worker` (background worker), `app_admin` (admin panel, narrow and audited), `authenticated` and `anon` (Supabase clients). Only `app_admin` and migrations may bypass tenant filters, and only through audited code paths.

Tables that must stay inaccessible to direct client access: everything in `private`, plus `ai_runs`, `usage_records`, `credit_ledger`, `audit_logs`, `consent_records`, `data_requests` (read through the API only).

## 3. Global reference tables (no `shop_id`)

| Table | Purpose and key columns | Constraints and notes |
|---|---|---|
| `countries` | `code char(2) pk`, `name`, `default_currency`, `default_language`, `status` (`design_only`,`enabled`), `legal_review_status`, `config jsonb` | `status='enabled'` requires approvals recorded; this is the switch for "country is live" |
| `languages` | `code pk` (BCP 47), `name`, `direction` (`ltr`,`rtl`), `ui_status`, `ai_support_level` (`tested`,`best_effort`,`none`) | drives the "tested / best effort" label |
| `currencies` | `code pk`, `minor_unit smallint`, `name` | `minor_unit in (0,2,3)` |
| `channels` | `key pk`, `kind`, `capabilities jsonb`, `status` | capabilities: templates, read receipts, reply window hours, media limits |
| `payment_providers` | `key pk`, `purpose` (`merchant_gateway`,`saas_billing`,`manual`), `capabilities jsonb`, `status` | one table for all gateways and manual methods |
| `couriers` | `key pk`, `capabilities jsonb`, `status` | |
| `ai_providers`, `ai_models` | provider, model key, capabilities (text, audio, vision, structured output), `status` | default model per language/task decided by evaluation |
| `country_capabilities` | `(country_code, capability_type, capability_key) pk`, `status` (`planned`,`approved`,`enabled`,`disabled`), `approved_at`, `notes` | the matrix: which channel, gateway, courier works in which country; avoids hard-coding |
| `permissions` | `key pk`, `description` | e.g. `orders.approve` |
| `plans`, `plan_prices`, `plan_limits` | plan, price per country and currency and interval, limit per `limit_key` | |
| `feature_flags` | `(key, scope_type, scope_id)`; `enabled` | scope: `global`, `country`, `shop`; enforced on the server |
| `prompt_versions` | `id`, `task`, `version`, `content_hash`, `status` | AI prompt versioning |

Retention: permanent. Writes only through migrations and the admin panel.

## 4. Identity and tenancy

| Table | Purpose | Keys and constraints | Indexes |
|---|---|---|---|
| `profiles` | one row per user (`user_id pk` references `auth.users`), display name, locale | user level, not tenant | |
| `shops` | the tenant. `name`, `slug`, `business_country`, `default_language`, `default_currency`, `timezone`, `status` (`onboarding`,`active`,`suspended`,`closed`), `catalog_enabled` | `unique (slug)`; FK to countries, languages, currencies; `unique (id)` implicit | `slug` |
| `shop_settings` | 1:1 with shop: `return_window_days` (0 to 90, default 7, 0 = no returns; migration 48, phase 113), `order_mode` (`auto`,`approval`), `auto_order_limit_minor` + currency, `delivery_charge_mode` (`advance`,`on_delivery`), `retention_chat_days`, `retention_media_days`, `ai_provider_key`, `ai_model_key`, `ai_quota_exhausted_action` (`stop`,`continue_paid`), `notification_prefs jsonb`, `instructions_text`, `rules jsonb`, `rules_version` | `pk (shop_id)`; CHECK `retention_chat_days >= 90`; `rules` validated by Zod before write | |
| `shop_languages` | customer conversation languages and dashboard language per shop | `pk (shop_id, language_code)`, `role` (`dashboard`,`customer`) | |
| `shop_currencies` | store currency and allowed transaction currencies | `pk (shop_id, currency)` | |
| `roles` | system roles (`shop_id is null`) and custom roles | `unique (shop_id, key)`; CHECK system roles cannot be edited by tenants | |
| `role_permissions` | `(role_id, permission_key)` | pk both | |
| `memberships` | user in shop with a role | `unique (shop_id, user_id)`; `status` (`invited`,`active`,`removed`); FK role | `(user_id)` for "my shops" |
| `invitations` | pending invites, token stored hashed, expiry | `unique (token_hash)` | |
| `shop_counters` | per-shop counters (order numbers) | `pk (shop_id, key)`; incremented inside the order transaction (row lock serializes per shop) | |

Platform staff (our team) are NOT in `memberships`. They live in `private.admin_users` (`user_id`, `role`, `mfa_enrolled`), and every access to a shop goes through `private.support_sessions` (reason, start, expiry).

Retention: permanent while the shop exists; `closed` shops follow the deletion policy (section 11).

## 5. Integrations, events and queue

| Table | Purpose | Keys and constraints | Indexes |
|---|---|---|---|
| `integration_accounts` | a shop's connection to a channel, commerce platform, gateway, courier, sheet or email provider. `provider_type`, `provider_key`, `status` (`pending`,`connected`,`error`,`disabled`,`revoked`), `external_account_id`, `capabilities jsonb`, `last_sync_at`, `last_error` | `unique (shop_id, provider_key, external_account_id)`; `unique (shop_id, id)` | `(shop_id, provider_type)` |
| `private.integration_credentials` | encrypted tokens: `integration_account_id pk`, `shop_id`, `ciphertext bytea`, `nonce`, `key_id`, `key_version`, `rotated_at`, `revoked_at` | FK `(shop_id, integration_account_id)`; never selected by client roles; contents never logged | |
| `channel_identities` | a customer's address on a channel (phone, PSID): `customer_id`, `channel_key`, `integration_account_id`, `external_id` | `unique (shop_id, integration_account_id, external_id)` | `(shop_id, customer_id)` |
| `private.webhook_events` | durable inbox of every inbound provider event | `unique (provider_key, dedupe_key)`; columns: `integration_account_id`, `shop_id` (resolved, nullable until resolved), `signature_verified`, `received_at`, `payload jsonb`, `status` (`accepted`,`processing`,`processed`,`failed`,`dead`), `attempts`, `next_attempt_at`, `last_error` | `(status, next_attempt_at)`, `(shop_id, received_at)` |
| `private.outbox_events` | transactional outbox: written in the same transaction as the business change | `unique (shop_id, idempotency_key)`; `aggregate_type`, `aggregate_id`, `event_type`, `payload jsonb`, `status`, `available_at`, `attempts`, `last_error`, `processed_at` | `(status, available_at)` |
| `external_refs` | maps our entity to the provider's id (Shopify product, Woo order, courier shipment) | `unique (integration_account_id, entity_type, external_id)`; `unique (shop_id, entity_type, entity_id, integration_account_id)` | |
| `integration_sync_state` | cursor and health per integration and resource | `pk (integration_account_id, resource_type)`; `cursor`, `last_success_at`, `last_error`, `status` | |

pg-boss keeps its own job tables in schema `pgboss` (attempts, retries, dead letters). The admin panel reads them through a view.

Retention: `webhook_events` 90 days after `processed` (raw payloads may contain personal data, then purged, row skeleton kept 12 months); `outbox_events` 30 days after processed; `external_refs` and sync state while the integration exists.

## 6. Customers, conversations, messages, media

| Table | Purpose | Keys and constraints | Indexes |
|---|---|---|---|
| `customers` | the shop's customer: `display_name`, `phone_e164`, `email`, `language_code`, `anonymized_at` | `unique (shop_id, id)`; unique `(shop_id, phone_e164)` where not null | `(shop_id, phone_e164)` |
| `customer_addresses` | `label`, `country_code`, `city`, `line1`, `line2`, `postal_code`, `geo`, `is_default`, `validated_at` | FK `(shop_id, customer_id)` | |
| `conversations` | one thread per customer identity: `channel_key`, `channel_identity_id`, `status` (`open`,`pending_merchant`,`closed`), `ai_mode` (`on`,`paused`,`human`), `assigned_membership_id`, `language_code`, `last_message_at` | `unique (shop_id, id)` | `(shop_id, status, last_message_at desc)` |
| `messages` | `direction` (`in`,`out`), `sender_type` (`customer`,`ai`,`merchant`,`system`), `external_message_id`, `content_type` (`text`,`audio`,`image`,`document`,`template`), `text`, `media_id`, `language_code`, `delivery_status`, `delivered_at`, `read_at`, `ai_run_id`, `expires_at` | `unique (shop_id, conversation_id, external_message_id)` makes inbound duplicates harmless | `(shop_id, conversation_id, created_at)`; partition by month when volume requires |
| `media_assets` | file metadata: `storage_path` (prefix `shop_id/`), `mime`, `size`, `sha256`, `kind`, `transcript text`, `expires_at`, `deleted_at` | storage RLS requires the path prefix to match a shop the user belongs to | `(shop_id, expires_at)` |

Denormalization: `conversations.last_message_at` (inbox sorting), updated in the same transaction as the message insert. Cheap and avoids a heavy aggregate.

Retention: messages follow `shop_settings.retention_chat_days` (default 365, minimum 90). Media follows `retention_media_days` (default 90). Expiry job deletes files first, then rows. Payment screenshots linked to a payment are kept as long as that payment record.

## 7. Catalog and inventory

| Table | Purpose | Keys and constraints | Indexes |
|---|---|---|---|
| `products` | `name`, `description`, `status` (`active`,`archived`), `default_language`, `translations jsonb` | `unique (shop_id, id)` | `(shop_id, status)` |
| `product_variants` | `sku`, `name`, `options jsonb`, `price_minor` + `currency`, `track_inventory`, `status` | FK `(shop_id, product_id)`; `unique (shop_id, sku)` where sku not null; CHECK `price_minor >= 0` | `(shop_id, product_id)` |
| `product_aliases` | glossary for matching: Roman Urdu, nicknames, local terms: `alias`, `language_code`, `source` (`merchant`,`learned`) | FK to product/variant within shop | trigram index on `alias` (pg_trgm), `(shop_id, language_code)` |
| `product_media` | images per product | FK pair | |
| `inventory_levels` | `pk (shop_id, variant_id)`; `on_hand int`, `reserved int`, `available` generated as `on_hand - reserved`, `version` | CHECK `on_hand >= 0`, `reserved >= 0`, `reserved <= on_hand` (the database itself blocks overselling) | |
| `stock_reservations` | `order_id`, `variant_id`, `quantity`, `status` (`active`,`committed`,`released`,`expired`), `expires_at`, `release_reason` | partial unique `(order_id, variant_id) where status='active'`; CHECK `quantity > 0` | `(status, expires_at)` for the expiry job |
| `inventory_movements` | append-only ledger: `delta_on_hand`, `delta_reserved`, `reason` (`reserve`,`release`,`sale`,`restock`,`adjustment`,`cancel_restore`,`external_sync`), `order_id`, `reservation_id`, `source`, `idempotency_key` | `unique (shop_id, idempotency_key)`: a repeated deduction is impossible | `(shop_id, variant_id, created_at)` |

How stock is changed (single rule): one SQL statement per variant inside the order transaction, for example `update inventory_levels set reserved = reserved + $q where shop_id=$s and variant_id=$v and on_hand - reserved >= $q` and check the affected row count. If 0 rows: not enough stock. The movement row and the level update happen in the same transaction, so the ledger and the level cannot drift. A nightly job re-computes levels from movements and reports differences.

Denormalization: `inventory_levels` (from movements). Reason: reading availability must be O(1) on every chat message. Maintained transactionally, reconciled nightly.

When the shop uses Shopify or WooCommerce, that platform is the source of truth (brief 3.5). Then `inventory_levels` is a synchronized mirror, `external_sync` movements record changes, and reservations are soft holds (see doc 02, section 12).

Retention: products permanent (archive instead of delete); movements 7 years or as local accounting law requires (assumption, legal check); reservations 90 days after final state.

## 8. Orders

| Table | Purpose | Keys and constraints | Indexes |
|---|---|---|---|
| `orders` | `order_number`, `customer_id`, `conversation_id`, `source_channel_key`, `status`, `currency`, `subtotal_minor`, `discount_minor`, `delivery_fee_minor`, `tax_minor`, `total_minor`, `delivery_fee_mode`, `payment_method_key`, `shipping_address jsonb` (snapshot), `customer_snapshot jsonb`, `placed_by_type` (`ai`,`merchant`,`customer`,`import`), `approved_by`, `approved_at`, `cancel_reason`, `version`, `idempotency_key` | `unique (shop_id, id)`; `unique (shop_id, order_number)`; `unique (shop_id, idempotency_key)` (no duplicate orders); CHECK `total_minor = subtotal_minor - discount_minor + delivery_fee_minor + tax_minor`; status CHECK list; FK `(shop_id, customer_id)` | `(shop_id, status, created_at desc)`, `(shop_id, customer_id)` |
| `order_items` | `variant_id` (nullable if variant later deleted), `product_name_snapshot`, `variant_name_snapshot`, `sku_snapshot`, `unit_price_minor`, `quantity`, `line_total_minor`, `attributes_snapshot jsonb` | CHECK `quantity > 0`, `line_total_minor = unit_price_minor * quantity` | `(shop_id, order_id)` |
| `order_events` | append-only history: `from_status`, `to_status`, `actor_type`, `actor_id`, `reason`, `metadata` | FK pair | `(shop_id, order_id, created_at)` |

Order statuses (transitions in doc 02): `draft`, `awaiting_confirmation`, `awaiting_approval`, `accepted`, `confirmed`, `fulfilling`, `completed`, `cancelled`. Acceptance and stock reservation happen at `accepted`. Payment and delivery states are in their own tables. A database trigger rejects status changes that are not in the allowed transition table (second line of defense behind the service code).

Snapshots: items copy name, SKU and price at order time, and the order copies the address and customer name, so history stays readable after the catalog changes. Denormalized totals are enforced by CHECK.

Retention: orders and items 7 years (assumption, local accounting and tax law, legal check); personal fields inside snapshots are anonymized on a deletion request while keeping the financial facts.

## 9. Payments (merchant's customers)

| Table | Purpose | Keys and constraints | Indexes |
|---|---|---|---|
| `payments` | `order_id`, `method_key` (`cod`,`gateway_link`,`manual_wallet`,...), `provider_key`, `integration_account_id`, `amount_minor` + `currency`, `status` (`pending`,`awaiting_review`,`authorized`,`confirmed`,`failed`,`cancelled`,`partially_refunded`,`refunded`), `verification_level` (`none`,`screenshot_checked`,`provider_confirmed`,`merchant_confirmed`), `external_payment_id`, `payment_link_url`, `reference_claimed`, `claimed_amount_minor`, `claimed_paid_at`, `proof_media_id`, `proof_flags jsonb` (known flag words only), `proof_received_at`, `status_reason`, `refunded_minor`, `confirmed_by`, `confirmed_at`, `expires_at`, `idempotency_key`, `version` | `unique (shop_id, provider_key, external_payment_id)` (per shop, NOT global: a global key would tell one shop that another shop used an id); `unique (shop_id, idempotency_key)`; partial unique `(shop_id, order_id) where status in ('pending','awaiting_review','authorized','confirmed','partially_refunded')` (one live payment per order); CHECK: `status='confirmed'` implies `verification_level in ('provider_confirmed','merchant_confirmed')` (a customer reference or screenshot alone can never confirm) | `(shop_id, order_id)`, `(status, expires_at)` |
| `payment_events` | append-only history of status changes (phase 104: written by a trigger only; provider webhook events are kept in the webhook inbox; a write path here, with `unique (shop_id, provider_key, provider_event_id)` where not null per shop, only if a first adapter shows it is needed) | none yet | `(shop_id, payment_id, created_at)` |
| `refunds` | `payment_id`, `order_id`, `return_id` nullable (same order, by a three column key), `amount_minor` + `currency`, `status` (`requested`,`approved`,`rejected`,`processing`,`completed`,`failed`), `mode` (`manual`,`gateway`), `reason_code` (codes only, no free text), `requested_by_type` (`merchant`,`ai`,`system`), `requested_by`, `decided_by`, `decided_at` (the person who approved or rejected; written by the trigger), `status_reason`, `external_refund_id` (provider refunds only), `completed_at`, `idempotency_key`, `version` | `unique (shop_id, idempotency_key)`; the sum of refunds that are approved, in progress or completed never exceeds the payment (trigger, with the payment row locked); a completed refund is added to the payment by a trigger (phase 111, migration 47) | `(shop_id, payment_id)`, `(shop_id, order_id)`, `(shop_id, status, created_at desc)` |
| `refund_events` | `refund_id`, `from_status`, `to_status`, `actor_type` (`user`,`system`,`ai`), `actor_id`, `reason` | append only; written by a trigger only | `(shop_id, refund_id, created_at)` |
| `returns` | `order_id`, `status` (`requested`,`approved`,`rejected`,`received`,`closed`), `requested_by_type`, `requested_by`, `reason_code`, `outcome` (`refund_requested`,`replacement_sent`,`no_remedy`,`item_never_sent`), `status_reason`, `decided_by`, `decided_at`, `received_at`, `closed_at`, `idempotency_key`, `version` | one open return per order (partial unique); opened only for a `completed` order | `(shop_id, order_id)` |
| `return_items` | `return_id`, `order_item_id`, `quantity` | append only; items of the return's own order, at most as many as ordered, while the return is `requested` | `(shop_id, return_id)` |
| `return_events` | `return_id`, `from_status`, `to_status`, `actor_type`, `actor_id`, `reason` | append only; written by a trigger only | `(shop_id, return_id, created_at)` |
| `returns` | `order_id`, `status`, `reason`, `evidence jsonb`, `approved_by` | FK pair | |
| `reconciliation_items` | `payment_id`, `provider_amount_minor`, `our_amount_minor`, `status` (`matched`,`mismatch`,`missing_at_provider`,`missing_here`), `checked_at` | | `(shop_id, status)` |

ChatDukan never holds customer money, so there is no wallet or payout table for merchant funds.

Phase 104 (migration 46, written, not run) built `payments` and `payment_events` only. `refunds`, `returns` and their histories came with phase 111 (migration 47); `reconciliation_items` comes with its phase. A payment is opened for the FULL order total of an accepted order (an advance payment of part of an order is a later extension). `reference_claimed` is a plain id (letters, digits, `. _ -`, 4 to 64 characters) so no sentence or name with spaces can be hidden in it. `proof_media_id` points to a chat media file; when that file is removed with the customer's media the link is cut by the database. Open question: the chat media retention (90 days by default) does not know that a payment still needs its proof picture (brief item 425).

Retention: payments, refunds and events 7 years (assumption, legal check). Proof screenshots follow the payment.

## 10. Delivery

| Table | Purpose | Keys and constraints | Indexes |
|---|---|---|---|
| `deliveries` | `order_id`, `method` (`own_rider`,`courier`), `courier_key` (courier only), `assignee_user_id` (a user with the rider role; set when assigned), `status` (`requested`,`assigned`,`picked_up`,`in_transit`,`delivered`,`failed`,`returned`,`cancelled`; the words of the courier status machine), `requested_by_type` (`merchant`,`system`), `requested_by`, `currency`, `cod_amount_minor` (the order's cash on delivery payment, fixed at opening), `cod_collected_minor` + `cod_collected_at` (recorded once), `cod_settled_at` (merchant, once, trigger writes the time), `failure_reason_code`, `status_reason`, `attempts` (trigger counts failures), `tracking_number`, `external_shipment_id`, `idempotency_key`, `version` | partial unique `(shop_id, order_id) where status in ('requested','assigned','picked_up','in_transit')` (one active delivery per order; a failed delivery no longer blocks); a delivered delivery with cash due has the cash recorded (check constraint and trigger); the move table is repeated by a trigger (phase 116, migration 49); no proof of delivery is stored (no decision) | `(shop_id, status, created_at desc)`, `(shop_id, assignee_user_id, status)` |
| `delivery_events` | `delivery_id`, `from_status`, `to_status`, `actor_type` (`user`,`system`), `actor_id`, `reason_code`, `reason` | append only; written by a trigger only | `(shop_id, delivery_id, created_at)` |
| `delivery_zones` | `name`, `country_code`, `rules jsonb`, `fee_minor`, `currency` | | |

COD cash: `cod_collected_minor` is recorded by the rider, `cod_settled_at` when the rider hands the cash to the merchant. A delivered COD order moves its COD payment to `confirmed` with `verification_level='merchant_confirmed'` only after the merchant or the settlement step confirms (rule in doc 02).

Retention: 7 years with the order.

## 11. SaaS billing (our own revenue)

| Table | Purpose | Keys and constraints |
|---|---|---|
| `subscriptions` | `plan_id`, `status` (`trialing`,`active`,`past_due`,`grace`,`canceled`,`expired`,`paused`), `provider_key`, `external_subscription_id`, `current_period_start`, `current_period_end`, `cancel_at_period_end`, `grace_until`, `currency`, `version` | `unique (provider_key, external_subscription_id)`; partial unique: one non-terminal subscription per shop |
| `private.subscription_events` | provider events: `provider_event_id`, `type`, `payload`, `status`, `processed_at` | `unique (provider_key, provider_event_id)` |
| `billing_invoices` | per period: amount, currency, status, provider reference | |
| `private.manual_payment_claims` | our fee paid by EasyPaisa or bank transfer: `provider_key`, `amount_minor`, `reference`, `proof_media_id`, `status` (`submitted`,`approved`,`rejected`), `reviewed_by` (admin), `reviewed_at` | only an admin approval changes a subscription |
| `usage_records` | append-only meter events: `meter_key` (`ai_message`,`voice_minute`,`image_analysis`,`template_message`,`sms`), `quantity`, `source_ref`, `idempotency_key` | `unique (shop_id, idempotency_key)` |
| `usage_rollups` | `(shop_id, meter_key, period_start)` with `quantity` | denormalized for instant limit checks, updated with the record in one transaction, reconciled by a job |
| `credit_ledger` | prepaid balance entries: `delta_minor`, `currency`, `reason` (`topup`,`usage`,`refund`,`adjustment`), `ref`, `idempotency_key` | append-only; `unique (shop_id, idempotency_key)` |
| `credit_balances` | `(shop_id, currency)`, `balance_minor` | CHECK `balance_minor >= 0` when the shop is prepaid; updated with the ledger row in one transaction |
| `shop_limit_overrides` | per-shop exceptions to `plan_limits` | |

Retention: invoices and ledgers 7 years (assumption); subscription events 24 months.

## 12. Notifications, audit, privacy

| Table | Purpose | Notes |
|---|---|---|
| `notification_endpoints` | `membership_id`, `kind` (`web_push`,`expo_push`,`whatsapp`,`sms`,`email`), `address` (encrypted for tokens), `enabled` | merchant chooses kinds |
| `audit_logs` | `shop_id` (nullable), `actor_type` (`user`,`ai`,`system`,`admin`), `actor_id`, `action`, `entity_type`, `entity_id`, `before jsonb`, `after jsonb` (redacted), `request_id`, `ip`, `user_agent` | append-only; monthly partitions; records sensitive admin and financial actions (refunds, approvals, role changes, credential changes, suspend, support sessions); retention 24 months minimum |
| `private.support_sessions` | admin access to a shop: `admin_user_id`, `shop_id`, `reason`, `started_at`, `expires_at` | no session, no access |
| `ai_runs` | per AI call: task, provider, model, prompt version, tokens, `cost_micros`, latency, status, validation result | prompt and output text stored only in redacted form and kept 30 days; metrics kept 12 months |
| `consent_records` | `customer_id` or merchant user, `purpose`, `granted`, `channel`, `text_version`, `created_at` | append-only |
| `data_requests` | `type` (`export`,`delete`), `customer_id`, `status`, `requested_at`, `completed_at` | drives the deletion job |

Deletion policy: a customer deletion request anonymizes the `customers` row (`anonymized_at`), removes addresses, channel identities, messages and media, and keeps orders and payments with personal fields blanked (financial records must stay). A shop closure starts a retention countdown, then the same job runs for the whole shop. Legal review decides the exact periods per country.

## 13. Row Level Security summary

| Tables | Client SELECT (members) | Client writes | Server writes |
|---|---|---|---|
| shops, shop_settings, memberships, roles | member of the shop | none | `app_api` with permission check |
| products, variants, aliases, inventory_levels, customers, conversations, messages, orders, order_items, payments, deliveries | member with the matching `*.read` permission | none | `app_api`, `app_worker` |
| usage and billing read models | `billing.read` permission | none | `app_api`, `app_worker` |
| everything in `private`, `ai_runs`, ledgers, audit | none | none | `app_api`, `app_worker`, `app_admin` as defined |

Client reads exist only so Supabase Realtime and a few list screens can work. All writes go through the backend. Backend roles also run under RLS: each request or job opens a transaction and calls `set_config('app.shop_id', <verified shop id>, true)`, and policies for `app_api` and `app_worker` require `shop_id = current_setting('app.shop_id')::uuid`. A forgotten `WHERE shop_id = ...` in code is then still safe. Details and tests are in doc 03.

## 14. Index and performance notes

1. Every tenant table starts its indexes with `shop_id`.
2. Hot paths: inbox list (`conversations` by shop, status, last_message_at), message history, product search (trigram on name and aliases), stock check and reserve (primary key on `inventory_levels`), job pickup (`status, next_attempt_at`).
3. Transactions stay short: no external API calls inside a transaction, ever. Providers are called by the worker after commit, using the outbox.
4. `messages`, `audit_logs`, `webhook_events`, `inventory_movements` are the growth tables. Plan monthly partitions for `messages` and `audit_logs` when counts justify (decision after load tests).

## 15. Open design questions (decide in later phases)

1. Single stock pool per shop in the first version; `inventory_locations` can be added later without breaking `inventory_levels` keys (add `location_id` with a default location).
2. Whether to store raw webhook bodies (bytea) for signature re-verification or only parsed JSON (default: parsed JSON plus hash).
3. Exact retention periods per country after legal review.
4. Whether `messages` needs partitioning from day one (default: no, measure first).

## 16. Implementation notes (added in phase 4B)

First migrations are in `supabase/migrations` (roles and helpers, reference tables, identity and tenancy). Differences from the design above:
1. RLS is enabled but not forced on the identity tables, because `private.create_shop()` (SECURITY DEFINER, owned by the migration role) must write the shop and its first owner membership together. No role used by the API, the worker or the clients is a table owner.
2. `countries.status` exists but the API still uses the `ENABLED_COUNTRIES` setting as the only switch.
3. `shops.created_by` is nullable (`on delete set null`). A shop can never lose its last active owner (trigger, SQLSTATE `CD003`).
4. Custom roles: the tables and the "role of another shop cannot be used" trigger exist, but `app_api` has no insert right on `roles` yet.
5. `app_worker` has no grants on these tables yet.
6. `invitations`, `shop_settings` and counters from the 0003 plan are not created yet (later phases).


## 17. AI, agents and platform scope (added in the AI architecture update; design only, no SQL written)

Full reasoning is in docs/05. All tables below are planned, none exist. Created in phase 8A unless another phase is named. Same conventions as section 1.

### 17.1 New tables

| Table | Purpose and key columns | Constraints and notes |
|---|---|---|
| `ai_agents` | `id`, `scope_type` (`shop`,`platform`), `shop_id` (null for platform), `kind` (`customer_chat`,`merchant_assistant`,`company_assistant`), `status`, `autonomy_level` (0 to 3), `config_version` | CHECK `(scope_type='shop') = (shop_id is not null)`; `unique (shop_id, kind)`; tenant FK for shop rows; RLS like other tenant tables for shop rows; platform rows invisible to tenant roles |
| `ai_tool_grants` | `agent_id`, `tool_key`, `enabled`, `limits jsonb`, `granted_by` | pk `(agent_id, tool_key)`; written only by human-authenticated routes; trigger rejects writes when `app.actor_type = 'ai'`; `tool_key` is validated against the code registry in CI |
| `ai_agent_runs` | `id`, `agent_id`, `scope_type`, `shop_id`, `trigger_type`, `principal_user_id` (nullable), `status`, `steps`, `tool_calls`, `cost_micros`, `started_at`, `ended_at`, `end_reason` | append-style (status updates only by the runtime); tenant RLS for shop rows |
| `ai_tool_calls` | `run_id`, `seq`, `tool_key`, `risk_class`, `input_hash`, `input_redacted jsonb`, `outcome`, `proposal_id`, `idempotency_key` | `unique (run_id, seq)`; `unique (agent_id, idempotency_key)` via the run; append-only |
| `ai_action_proposals` | `id`, `agent_id`, `run_id`, `scope_type`, `shop_id`, `tool_key`, `input jsonb` (validated), `summary` (backend generated), `evidence jsonb` (ids), `status` (`proposed`,`approved`,`rejected`,`expired`,`executing`,`executed`,`failed`,`cancelled`), `expires_at`, `decided_by`, `decided_at`, `failure_reason`, `version` | transition table plus trigger (same pattern as orders); `decided_by` must be a human principal; unique execution key `proposal:{id}` |
| `ai_memory_items` | `id`, `scope_type`, `shop_id`, `agent_id`, `kind`, `content`, `source`, `created_by`, `expires_at`, `deleted_at` | RLS: shop rows by `shop_id`, platform rows only for platform scope; pattern validator rejects phone, email and card shapes; no row copies across scopes |
| `ai_notes` | `shop_id`, `conversation_id` (not null, tenant FK pair, cascade), `agent_id`, `run_id`, `text` (1 to 1000), `created_at` | internal notes written by the `bounded_write` tool; shop RLS; shown only to the merchant. Phase 134 (migration 54): no insert or update right for any role; the only way in is `private.ai_add_note` (worker, AI run only), which counts the notes of the last 24 hours against the cap of the grant (`max_notes_per_day`) and returns the same note for the same run, conversation and text; the worker reads and deletes only inside a privacy request |
| `followup_tasks` | `shop_id`, `conversation_id` (not null, tenant FK pair, cascade), `agent_id`, `run_id`, `title` (1 to 200), `due_at` nullable, `status` (`open` or `done`), `done_at`, `done_by` (profile, set null), `created_at` | follow-up to-dos set by the `bounded_write` tool `followup.create` (phase 141, migration 57); no insert or delete right for any role, the only way in is `private.ai_create_followup` (worker, AI run only), which counts the tasks of the last 24 hours against the cap of the grant (`max_followups_per_day`), allows 20 open tasks per conversation and returns the same task for the same run, conversation and title; a person may only move an open task to done (policy), the worker reads and deletes only inside a privacy request; deleted when the customer is erased |
| `ai_budgets` | `scope_type`, `shop_id`, `agent_kind`, `period`, `limit_micros`, `max_run_micros`, `max_steps` | writes human-only; platform budget is a row with null `shop_id` |
| `ai_kill_switches` | `scope_type`, `shop_id`, `agent_kind`, `tool_key`, `state`, `reason`, `set_by`, `set_at` | human-only writes; checked fail closed; plus env `AI_DISABLED_SCOPES` (docs/05 section 13) |
| `ai_routes` | `task`, `language_code` (nullable), `scope_type`, `primary_model_key`, `fallback_model_key`, `status`, `approved_by` | model must have the capability flags the task needs; changed by admin only; phase 24 |
| `ai_recommendations` | `id`, `shop_id`, `agent_id`, `run_id`, `kind` (`refund`, `payment_hint`, `restock`, `other`), `order_id`/`payment_id` nullable, `suggested_amount_minor` + `currency` (backend computed), `reason_code`, `evidence jsonb` (ids), `confidence`, `rationale` (advisory text), `status` (`open`,`dismissed`,`converted`,`expired`), `converted_to_id` | created in phase 39A; tenant FK pair for order and payment; shop RLS; visible to members holding the permission of the underlying data (for refund kind: `refunds.approve` or `payments.read`); amounts written only by the backend function, never from model text | Phase 124 (migration 52): `decided_by`, `decided_at`, `status_reason`; a person with `refunds.approve` may move an open row to `dismissed` or `converted` (trigger `ai_recommendations_update_guard`), nothing else changes.
| `platform_cost_entries` | `id`, `period_month` (date, first day), `category` (`hosting`,`database`,`email`,`sms`,`domain`,`other`), `vendor`, `amount_minor`, `currency`, `note`, `entered_by`, `entered_at`, `superseded_by` | created in phase 33D; platform scope only, no `shop_id`; written only by human admin API (no agent tool), audited; corrections add a row and mark the old one superseded, never delete; read by `app_platform_ai` through a `platform_ops` view |
| `platform_reports` | `id`, `kind` (`ai_cost`,`ai_usage`,`platform_health`,`ai_provider`), `period_start`, `period_end`, `tables jsonb` (backend built figures), `narrative`, `narrative_checked bool`, `delivered_at`, `created_by_agent_id` | created in phase 33D; platform scope only, no `shop_id`; read by `app_platform_ai` and platform admins; retention 12 months |
| `ai_change_proposals` | `kind`, `target`, `diff`, `evidence`, `scope_type`, `shop_id`, `eval_run_id`, `status`, `approved_by` | self-improvement proposals only; phase 53D |
| `private.admin_users` | `user_id`, `role`, `mfa_enrolled`, `status` | minimal version in 8A (already planned in section 4 text); UI in phase 51 |

### 17.2 Extended tables

0. `refunds` (section 9): `requested_by_type` allowed values include `ai` (phase 38 defines the list). `approved_by` must reference a human profile and be set for every status after `requested`; a trigger rejects a status change to `approved`, `processing` or `completed` when `app.actor_type = 'ai'`. Refund execution fields are written only by the worker after human approval. This tightens, and does not replace, the existing sum-of-refunds rule.

1. `prompt_versions` (section 3): add `scope_type`, `agent_kind`, `status` states `draft`, `evaluating`, `approved`, `active`, `retired`, `eval_run_id`, `approved_by`, `activated_at`, `previous_version_id`. Immutable once `approved`. At most one `active` per (task, agent_kind, scope).
2. `ai_runs` (section 12): add `agent_id`, `agent_run_id`, `scope_type`, `route_used` (primary or fallback).
3. `audit_logs` (section 12): add `scope_type`, `agent_run_id`, `approved_by`; `actor_type='ai'` already exists.
4. `usage_records` meters: add `assistant_run` (if decision D3 default is accepted).

### 17.3 Platform schemas and role

1. `platform_ops` (views): class A data only (plan, subscription state, usage meters, AI cost and tokens per shop, agent kind, model and task, queue and failure counts, latency, integration health). No message text, no customer, order, payment or product content, and no per-shop order or revenue figures. A minimal set of views is created in phase 33D (AI cost, AI usage, AI provider health, platform performance); phase 53A adds the rest.
2. `platform_agg` (tables filled by a worker job): class C aggregates with `suppressed` flags and metric definitions (`min_shops`, `min_records`, `max_dimensions`).
3. Role `app_platform_ai`: NOBYPASSRLS, no grant on `public` tenant tables or `private`, SELECT only on `platform_ops` and `platform_agg`. A test enumerates every table in `information_schema` and expects permission denied for this role.
4. Aggregation job role: reads tenant tables through a narrow, reviewed set of functions, writes only `platform_agg`. It is not reachable by any agent.

### 17.4 RLS summary additions

| Tables | Shop members | `app_api`/`app_worker` | `app_platform_ai` |
|---|---|---|---|
| `ai_agents`, `ai_agent_runs`, `ai_tool_calls`, `ai_action_proposals`, `ai_memory_items`, `ai_notes` (shop rows) | read with `ai.use` or `ai.manage` | tenant policy on `app.shop_id` | none |
| `ai_tool_grants`, `ai_budgets`, `ai_kill_switches` | read with `ai.manage` | write only on human-authenticated paths | none |
| platform rows of the same tables | none | none (platform runtime uses its own policy) | scoped policy only where the tool needs it |
| `platform_ops`, `platform_agg` | none | none | SELECT |

### 17.5 Migration plan note

The migration list in docs/04 section 6.1 gets one more file, `0012a_ai_governance` (phase 8A), before `0012_ai_runs_prompts_consent_privacy`. Revision 3 (8A review, docs/05 section 7.4): 8A creates only `ai_agents`, `ai_tool_grants`, `ai_budgets`, `ai_kill_switches`, `private.admin_users`, role `app_platform_ai` and its schemas. Every other table in section 17.1 is created by the phase that first uses it: `ai_agent_runs` and `ai_tool_calls` in 33A, `ai_memory_items` in 33B, `ai_action_proposals` in 33C, `ai_recommendations` in 39A, `ai_notes` in 39B, `platform_reports` and `platform_cost_entries` in 33D, `ai_routes` in 24, `ai_change_proposals` in 53D. This overrides the sentence above section 17.1 that says "created in phase 8A unless another phase is named". Phase 8A tests it with an extended `isolation.sql`. Not written, not run.

## 18. Phase 5 addition (written, not run)

Migration `20261031120000_account_security.sql` adds one function and no table: `private.account_security(p_user_id uuid)` returning `(email_verified boolean, mfa_enrolled boolean)`. It reads `auth.users.email_confirmed_at` and `auth.mfa_factors` (only `status = 'verified'` counts) through a security definer function with an empty search_path, answers only when `p_user_id = private.current_user_id()`, is revoked from public and granted to `app_api` only (`app_worker` gets nothing). It assumes Supabase's auth table and column names as known when written; the first real run must confirm them (`supabase/tests/account_security.sql`). No RLS change, no new public table.

## 19. Phase 6 addition: audit log, integration accounts, integration credentials (written, not run)

Migration `20261101120000_audit_and_secrets.sql` (migration 5). Nothing here has been applied to a database yet.

1. `public.audit_logs` is created as designed in section 12, with the AI extensions of section 17.2 item 3 (`scope_type`, `agent_run_id`, `approved_by`). Differences and details:
   - Primary key is `id bigint generated always as identity` (used as the paging cursor; returned to clients as a decimal string).
   - `scope_type` is `shop` or `platform`; a row has a `shop_id` exactly when its scope is `shop`. Backend roles may insert `shop` rows only. `platform` rows come with the admin phases (51, 52).
   - No foreign keys on `shop_id` and `actor_id`: history must outlive a deleted shop or user.
   - Shape checks: a `user` row needs an actor id; an `ai` row needs an agent id and a run id; a `system` row has no actor id; `before` plus `after` together are at most 16 KB.
   - Append-only twice: no UPDATE, DELETE or TRUNCATE grant for any backend role, and triggers (`CD010`) that refuse the change even for the table owner. Deleting old rows (24 month retention) is NOT built; it needs a reviewed maintenance script or partition drops (open item).
   - Insert policy: the row's shop must equal the shop of the transaction, and a `user` row must name the user of the transaction. `app_api` may also read its own shop's rows (for the audit route); `app_worker` may only insert.
   - No partitions yet (section 12 plans monthly partitions "after load tests").
2. `public.integration_accounts` exists now (docs/01 section 5) because credentials need it as a foreign key. Columns as in section 5. `provider_key` has a format check but no reference table yet (comes with the first adapter, phase 22). `unique (shop_id, provider_key, external_account_id)` allows several pending rows with no external id; phase 22 decides whether that needs tightening. No DELETE grant: a connection is revoked by status; deleting the shop cascades.
3. `private.integration_credentials` as designed in section 5, with these deviations:
   - Two extra columns, `wrapped_key` and `wrap_nonce`, hold the wrapped data key (the envelope needs somewhere to keep it). Also `format_version`.
   - The four binary columns are nullable only for a revoked row: a live row has all four, a revoked row has none (check constraint). Revoking wipes the secret instead of only flagging it. `key_id` and `key_version` stay as history.
   - Size checks: nonces 12 bytes, wrapped key 48 bytes, ciphertext 17 to 16400 bytes (secrets up to 16 KB).
   - No DELETE grant. `app_api` and `app_worker` may select, insert and update under the one-shop policy. Clients (`anon`, `authenticated`) have no grant at all.
4. `private.list_stale_credentials(key_id, key_version, limit)` is the only cross-shop read in the system so far: security definer, empty search_path, returns `(shop_id, integration_account_id)` of live credentials not wrapped by the given key version, never any secret or key. Granted to `app_worker` only. It exists because master key rotation must visit every shop while the worker runs under a one-shop policy. It is a deliberate exception to tenant isolation and must be covered by the isolation suite (phase 8).
5. Checks: `supabase/tests/audit_and_secrets.sql` (not run) and text guards in `backend/src/db/seed-sync.test.ts`.

## 20. Phase 8A as built: AI governance foundation (written, not run)

Migration `20261102120000_ai_governance.sql` (migration 6). Not applied to any database. It follows section 17 with the trimming of docs/05 section 7, and these concrete choices:

1. Role `app_platform_ai`: `nologin noinherit nobypassrls`, no grant on any table of `public` or `private`, no usage on `private`; usage on the empty schemas `platform_ops` and `platform_agg` only (views arrive in 33D).
2. Permissions: `ai.use` and `ai.approve` are added to `public.permissions` and given to the system roles owner and admin (not staff, not rider). The platform permissions (`platform_ai.*`) are NOT database rows: the key pattern of the table forbids them and a shop role must never be able to hold them. They live in `shared/src/ai.ts` and are enforced against `private.admin_users` in phases 51 and 52.
3. `private.admin_users` (`user_id` referencing `auth.users`, `role` in support, finance, engineer, super_admin, `mfa_enrolled`, `status`): minimal, closed to every backend role (revoked, no policy). Changes need a human actor.
4. `ai_agents`: scope and shop consistency, kind consistent with scope (Company AI is the only platform agent), `unique (shop_id, kind)` plus a partial unique index for platform agents, autonomy 0 to 3 (default 1), status default `disabled`. The platform `company_assistant` row is seeded switched off at level 0. No DELETE for any role.
5. `ai_tool_grants`, `ai_budgets`, `ai_kill_switches` carry `scope_type` and `shop_id` themselves (copied, then checked by a trigger against the agent for grants) so every row policy has the same shape as other tenant tables. Deviation from the table in section 17.1: `ai_tool_grants` has `scope_type` and `shop_id` columns; `ai_kill_switches` has a `target` column (`everything`, `all_shops`, `platform`) for platform-level rows. Budgets: `max_run_micros <= limit_micros`, `max_steps` 1 to 50, one row per scope, kind and period.
6. RLS: one policy per table for `app_api` and `app_worker`, only shop-scope rows of the shop in the transaction. Platform rows are invisible to both. Deviation from section 17.4: shop members do not read these tables directly through Supabase; no client grant exists. The API reads them (for `ai.manage` holders) and client policies come with the screens.
7. Who writes what (column grants plus guards): `app_api` inserts agents, grants, budgets, switches and updates the permitted columns; `app_worker` may only read grants and budgets, update agent `status` and `config_version`, and insert or update kill switches.
8. Human-only rule. New function `private.current_actor_type()` reads `app.actor_type`, set by the backend in every transaction (`user`, `system`, `ai`; missing gives `none`). Guard triggers on INSERT and UPDATE of all five tables accept only `user`. Two narrow exceptions for background jobs (`system`): switch an agent off (`status` paused or disabled, autonomy level unchanged) and turn a kill switch ON. Stricter than docs/05 section 4.2, which only rejected `ai`: here a missing or unknown actor is rejected too (fail closed). An agent's scope, shop and kind can never change. Honest limit: the database cannot prove the backend told the truth about the actor; grants and code paths are the main protection, this is the safety net.
9. `private.ai_is_blocked(shop, agent_kind, tool_key)`: security definer, empty search path, returns one boolean. True if any switch in state `blocked` matches: shop switch, platform `all_shops`, `platform` or `everything`, optionally narrowed by agent kind and tool. Fails closed: unknown kind, null kind, or a shop id different from the transaction's shop answer true (leaks nothing about other shops). Granted to `app_api` and `app_worker`.
10. Audit extensions (scope, agent run id, approver, actor type `ai`) were already added in phase 6 (section 19). How the platform runtime writes platform-scope audit rows is not defined yet (phase 33D).
11. Checks: `supabase/tests/ai_governance.sql` (not run), the extended `isolation_suite.sql` registry (five more tables), text guards in `backend/src/modules/ai/governance.guard.test.ts`.

## 21. Phase 9 as built: privacy framework (written, not run)

Migration `20261103120000_privacy.sql` (migration 7). Not applied to any database. Customers, messages, media and AI memory do not exist yet, so this phase builds the frame that each of them must declare itself in.

1. `public.shop_privacy_settings` (`shop_id` pk): `retention_chat_days` in 90, 180, 365 (default), 730 (brief 3.8); `retention_media_days` in 30, 90 (default), 180, 365 (the list is an assumption); `ai_memory_days` in 90, 180, 365 (default), 730 (docs/05 section 10). Deviation from section 5: these columns live here, not in `shop_settings` (phase 11), and a missing row means the defaults. Changes need a human actor (same guard as migration 6).
2. `public.consent_records`: append-only (UPDATE and TRUNCATE refused for everyone with CD030, no DELETE grant), `subject_type` customer or member, `purpose` in messaging_opt_in, marketing, data_processing, terms, privacy_notice, ai_processing, `granted`, `channel`, `text_version`, `source` (merchant_recorded, customer_action, system), `recorded_by`. The row policy forces the shop of the transaction, makes a merchant-recorded row name the person recording it, and lets a member's own consent be written only by that member. No foreign key to customers yet (phase 19). `shop_id` is required, so a member's acceptance of the terms is recorded inside a shop.
3. `public.data_requests`: `type` export or delete_customer, `customer_id`, `status` requested, processing, completed, failed, cancelled with an enforced order (a finished request never changes; what it is about never changes), `requested_by`, timestamps set by the database, `failure_code`, `result` (object, at most 8 KB, counts per handler only, never personal content). One open request per shop, type and customer. Only a person or a background job may change it (CD020 for an AI or unknown actor).
4. `private.list_shop_ids(after, limit)`: security definer, ids only, in id order, worker only. The retention sweep needs to visit every shop while the worker runs under a one-shop policy. This is the SECOND deliberate cross-shop read (the first is `list_stale_credentials`); the isolation suite must keep covering both.
5. No client (Supabase role) access to any of the three tables; the API serves them to holders of `privacy.manage`. Deviation from the idea of client reads in section 17.4 style tables: API only for now.
6. The personal data map (`backend/src/modules/privacy/data-map.ts`) is the rule behind this: every table of the isolation registry has an entry (subject, personal columns, erase rule, retention rule, note), and planned tables (customers, messages, orders, payments, AI runs, tool calls, memory, notes, proposals, recommendations) are listed with their phase. A CI test fails when a table is added without an entry.
7. Checks: `supabase/tests/privacy.sql` (not run) and the extended `isolation_suite.sql` registry (three more tables).

## 22. Phase 10 as built: onboarding (written, not run)

Migration `20261104120000_onboarding.sql` (migration 8). Not applied to any database.
1. `public.shop_onboarding` (`shop_id` pk): `answers` jsonb (an object, at most 16 KB, one key per wizard step, choices only), `completed_at` and `completed_by` (always together). Changes need a person (same guard as retention). Once completed the row is frozen (CD040): Settings (phase 11) is where answers change afterwards. No client access, no DELETE, no access for the job role.
2. `private.complete_onboarding(shop, language, currency)`: security definer, the ONLY way a shop moves from `onboarding` to `active` (the backend roles have no UPDATE on `shops`). It checks that the shop is the one of the transaction and that the person of the transaction is an active member with `settings.write` (it cannot use `private.has_permission`, which reads the Supabase session that backend roles do not have). While in onboarding it also sets the shop's default language and currency. Refuses (CD040) a shop that is not in onboarding. Granted to `app_api` only.
3. `private.request_keys` (`user_id`, `key`, `shop_id`): idempotency keys for creating a shop (brief item 23). Per person, insert and select only. Tiny rows; a cleanup job comes with the job queue (phase 18).
4. Until Settings (phase 11) creates `shop_settings`, the answers stay in `shop_onboarding`. Completion writes what already has a home: retention to `shop_privacy_settings`, and the member's acceptance of the terms and the privacy notice to `consent_records` (subject `member`, source `merchant_recorded`, channel `in_app`). Phase 11 must copy the remaining answers (languages, channels, payments, ordering, delivery, AI provider, notifications) to their real tables.
5. Classified in the isolation registry (`shop_onboarding` tenant, `request_keys` user) and in the personal data map.
6. Checks: `supabase/tests/onboarding.sql` (not run) and the extended `isolation_suite.sql`.

## 23. Phase 11 as built: settings (written, not run)

Migration `20261105120000_settings.sql` (migration 9). Not applied to any database.
1. `public.shop_settings` (`shop_id` pk): `order_mode` automatic (default) or approval, `auto_order_limit_minor` (1 to 1,000,000,000, in the SHOP's currency; present exactly when the mode is automatic), `delivery_methods` (own_riders, couriers; one or both), `ai_provider_key` (openai, anthropic, google), `notification_prefs` (`{"channels": [...]}`, at most 1 KB), `updated_by`. Deviations from section 5: the mode value is `automatic` (not `auto`), the same word the wizard and the API use; retention stays in `shop_privacy_settings` (phase 9); `ai_model_key`, `ai_quota_exhausted_action`, `instructions_text`, `rules` and `rules_version`, `delivery_charge_mode` are NOT created now (they belong to the AI, rules and delivery phases). Changes need a person (guard of migration 6).
2. `public.shop_languages` (`pk (shop_id, language_code, role)`): role dashboard or customer. Exactly one dashboard language (partial unique index). The service always replaces the whole set in one transaction (delete, then insert), which keeps "at least one customer language"; the database does not enforce that minimum. Changes need a person.
3. `private.update_shop_basics(shop, name, language, timezone, currency)`: security definer, the controlled way to change what a settings screen may change (the backend roles still have no UPDATE on `shops`). NULL means keep. Same checks as `complete_onboarding` (shop of the transaction, active member with `settings.write`). Refuses a shop that is not in onboarding or active (CD040). The business country never changes through it. The currency changes only while the shop is in onboarding (CD041); after that a currency change needs its own flow once orders and payments exist.
4. Rows are shop scoped (API only, no client access); `app_worker` may read settings and languages.
5. The assistant autonomy level is NOT stored here: it stays in `ai_agents.autonomy_level` (human only, migration 6). Settings only reserves its place in the contract (`assistant: { available: false, autonomy_level: null }`).
6. Onboarding completion now copies the wizard answers to these tables (order mode and limit, delivery, AI provider, notifications, languages) in the same transaction (closes brief item 83 for those answers; `shop_onboarding` stays as frozen history).
7. Checks: `supabase/tests/settings.sql` (not run) and the extended `isolation_suite.sql` registry.

## 24. Phase 13 as built: catalog with runtime attributes, and the courier registry (written, not run)

Migration `20261106120000_catalog.sql` (migration 10). Not applied to any database. Two owner rules shaped it: (A) new business categories are data, never tables; (B) couriers and last-mile providers plug in without schema change.
1. Reference tables (same for everyone, read by `authenticated`, `app_api`, `app_worker`, written only by migrations or a future admin panel): `catalog_units` (code, kind count/weight/volume/length, `allows_fraction`), `catalog_categories` (key, `parent_key`, `labels` jsonb with English required, `default_unit`, `default_tracking`, status), `catalog_attribute_defs` (pk `(category_key, key)`, `level` product or variant, `value_type` text/integer/decimal/boolean/enum/date, `labels`, `required`, `constraints` jsonb with min, max, max_length, decimals, options). Seeds: units, four categories (general, clothing, mobile_phones, grocery) and 12 attribute definitions. A new vertical is INSERT rows. Definitions are inherited from parent categories (nearest wins).
2. `public.products`: `category_key`, `attributes` jsonb (at most 8 KB, must be an object), `status` draft/active/archived, name 1 to 200, description at most 2000. `unique (shop_id, id)` so a variant can only point at a product of its own shop. No DELETE.
3. `public.product_variants`: `price_minor` (1 to 1,000,000,000, shop currency, price of ONE `unit_code`), `unit_code`, `quantity_step` and `min_quantity` numeric(12,4) (fractions for weight: 0.25 kg), `tracking` none/serial/batch (the flag only; the per-unit numbers such as IMEI belong to inventory, phase 15), `attributes` jsonb (at most 4 KB), `sku` (letters, digits, dot, underscore, hyphen; unique per shop ignoring case, archived variants keep theirs), `position`. A trigger refuses fractions for units that do not allow them.
4. `public.couriers` (registry, rule B): key, name, `kind` own_riders/manual/api/webhook_only, `countries` (empty means any), `capabilities` jsonb (open set), `adapter_key`, `status` planned/available/disabled. The database refuses `available` without an `adapter_key`. Seeds: `own_riders` and `manual_courier`, both planned and without adapter. No provider is named anywhere; provider rows are added later by data migration, after terms and countries are verified. Shipment tables (provider data in jsonb, status machine in `backend/src/couriers/adapter.ts`) come with phases 39 and 40 because they need orders.
5. Grants: the API may select and insert; update only on listed columns (never `shop_id`, `product_id`, `id`); the job role reads. No client access. Both product tables need a person actor (migration 6 guard).
6. Checks: `supabase/tests/catalog.sql` (not run) and the extended `isolation_suite.sql` registry.

## 25. Phase 40A as built: logistics foundation (written, not run)

Migration `20261107120000_logistics_foundation.sql` (migration 11). Not applied to any database. Owner decision (revision 4): logistics is database driven and rules based, provider independent; AI is only a narrow exception agent (phase 40B).
1. Reference tables (read by `authenticated`, `app_api`, `app_worker`; written only by migrations or the admin panel): `courier_provider_settings` (timeout, rate limit, retries, quote time to live, whether the provider recognises our reference, whether we can look a booking up, status map, starting reliability), `courier_serviceability` (courier, country, city or whole country, service level, cash on delivery, max weight), `courier_rate_cards` (weight bands, base, per kg, cash on delivery fee and share, ETA range, validity). All three are empty apart from one settings row per existing courier: no real provider data was entered.
2. Shop tables (RLS by current shop, no client access): `shop_courier_rates` (the merchant's own negotiated rates, win over platform cards), `shop_courier_settings` (pk shop and courier; enabled, priority, link to `integration_accounts` by a composite foreign key, non-secret config, connection status; a trigger refuses to enable a courier that is not `available`; only a person changes settings, the job role may record a connection check), `shop_courier_reliability` (computed by a job), `shop_delivery_policies` (weights adding to 100, preferred courier, fee limit, share of order, daily spend limit, approval threshold, auto dispatch off by default, alternatives allowed, max booking attempts, cash on delivery allowed; person only), `delivery_quotes` (coarse request only, sha256 fingerprint, fee, ETA, expiry, status valid used expired superseded; at most one valid quote per shop, courier and fingerprint; a used quote names its job), `courier_selections` (append only: candidates with scores and rejection reasons, the policy as it was, the chosen quote, link to an earlier selection after a failure).
3. No personal data: quotes and selections hold country, city, area and weight band, never a street, name or phone. Full addresses will live in the delivery job.
4. NOT built here because they need `orders` (phases 34, 35) and delivery states (39): `delivery_jobs`, `booking_attempts` (unique key that allows one live booking per job), `tracking_events`, delivery status history, courier webhook events (they use the event inbox of phase 17), retry records. Their migration must be timestamped after the orders migration and will add the foreign keys from `delivery_quotes.used_by_job_id` and `courier_selections.delivery_job_id` (plain uuid columns now). The personal data map gets the address fields then.
5. Recovery: the migration lists the drop order. Safe before data exists; after merchants saved data, dump first and prefer a forward fix; selection records are an audit trail and are not dropped once a booking refers to them.
6. Checks: `supabase/tests/logistics.sql` (written, not run), `backend/src/logistics/logistics.guard.test.ts` (written, not run), the extended isolation registry and `isolation_suite.sql`.

## 26. Phase 14 as built: bulk product import (written, not run)

Migration `20261108120000_catalog_import.sql` (migration 12). Not applied to any database.
1. One table, `public.catalog_import_batches`: primary key `(shop_id, import_id, batch_no)`; source csv or xlsx; file name (display only); category; product status; rows received (1 to 500); counts of products and variants created and of products and rows rejected; `errors` (a capped jsonb list of row, column, code and message, 16 KB at most, never cell values) and a truncation flag; who and when.
2. The primary key is the idempotency key of a batch. The API writes the record once, in the same transaction that creates the products of the batch, so sending the same `import_id` and `batch_no` again finds the record and creates nothing. Two requests racing for the same batch: the later insert fails and its whole transaction (products included) is rolled back.
3. Append only (select and insert, no update, no delete), person only (trigger), shop scoped by row security, API and job role read. No rows and no cell values are stored; nothing in the table is personal data.
4. Products created by an import are ordinary products and variants (migration 10); they do not point at this table. Dropping the table loses only the history and the replay protection. Rollback note is in the migration.

## 27. Phase 15 as built: inventory (written, not run)

Migration `20261109120000_inventory.sql` (migration 13). Not applied to any database.
1. Three tables, all shop scoped by row security and open to the API and job roles only: `inventory_levels` (one row per variant: `on_hand`, `reserved`, generated `available`, `version`), `stock_reservations` (one hold of one variant for one order, status `active`, `committed`, `released`, `expired`, optional `expires_at`) and `inventory_movements` (append only ledger with the level after each change and a unique `(shop_id, idempotency_key)`).
2. The database refuses overselling itself: `on_hand >= 0`, `reserved >= 0`, `reserved <= on_hand`. A unit that does not allow fractions only takes whole quantities (trigger on all three tables). Quantities are `numeric(14,4)`, so grocery by weight works.
3. One live hold per order and variant (partial unique index). A hold leaves `active` only through `UPDATE ... WHERE status = 'active'`, and only the caller whose update touched a row moves the level. So release, expiry and sale each happen once, whatever races.
4. Taking stock is one conditional UPDATE per variant (`where on_hand - reserved >= qty`); the level update, the reservation and the ledger row are written by the caller's own transaction. Lines are handled in variant id order so two orders never wait on each other in a circle. Expiry selects due holds with `FOR UPDATE SKIP LOCKED`, so several workers can run at once.
5. A variant without a level row has no stock. The first adjustment creates the row. Order ids are plain uuids until the orders migration adds the foreign key. `product_variants` gained a `(shop_id, id)` unique key so stock rows can only point at a variant of the same shop.
6. Ledger reasons: `reserve`, `release`, `expire`, `sale`, `restock`, `adjustment`, `cancel_restore`, `external_sync`. Keys: `reserve:{id}`, `release:{id}`, `expire:{id}`, `sale:{id}`, `adjust:{uuid from the screen}`. The nightly check (`findDrift`) compares each level with the sum of its ledger and with the sum of its live holds.
7. Serial and batch units are NOT built (brief item 123). Rollback note is in the migration header: only safe before orders use stock.

## 28. Phase 16 as built: public catalog link page (written, not run)

Migration `20261110120000_public_catalog.sql` (migration 14). Not applied to any database. NO new table.
1. The switch is the column `shops.catalog_enabled` (default `false`, migration 3). A shop is private until a person with `catalog.write` turns the page on, and it can only be turned on while the shop is `active`.
2. `private.set_catalog_enabled(shop, enabled)` is the one way to change the flag (`app_api` has no UPDATE on `shops`). It checks: the shop of the transaction, a real signed-in member holding `catalog.write`, a human actor (AI agents and jobs get `CD020`), and the shop status (`CD042` when turning on a shop that is not active; turning off is always allowed). It returns the previous value so the service audits only real changes.
3. `private.public_catalog_shop(slug)` answers "which shop is behind this link?" for a request with no person. It returns at most one row, only for a well formed slug of an active shop with the page on, and only four columns: id (never sent to the visitor), name, currency, language. Unknown, off, suspended and malformed all return no row. It is the third deliberate cross-shop read (after `private.list_stale_credentials` and `private.list_shop_ids`) and is granted to `app_api` only.
4. Products are read afterwards by the normal role under row level security in a job transaction whose shop id is the one the function returned. The list is an allow list of columns; a SKU, stock numbers, authors, attributes and tracking are never selected. A product is offered when it is `active` and has an active variant. In stock means `available >= min_quantity`; a variant with no stock row is not in stock.
5. SQL test: `supabase/tests/public_catalog.sql` (added to `run-all.sh`).

## 29. Phase 17 as built: webhook inbox (written, not run)

Migration `20261111120000_webhook_inbox.sql` (migration 15). Not applied to any database. One table, five narrow functions.
1. `private.webhook_events` (docs/01 section 5, with these decisions): unique `(provider_key, dedupe_key)`; `shop_id` and `integration_account_id` are both set or both null (unresolved events have no shop), tied by a composite foreign key to `integration_accounts (shop_id, id)` with cascade, so an event belongs to a shop only through that shop's own account; `signature_verified` must be true (the database refuses an unverified event); the raw body is NOT stored, only `body_sha256` and the parsed `payload` (docs/01 section 10 item 2); `customer_id` is empty until a later phase links the event to a customer; `payload_purged_at` can only be set together with a blank payload.
2. Row level security: backend roles see only rows of the shop of their transaction; unresolved rows are invisible to them. The API may blank a payload (column grant on `payload`, `payload_purged_at` only); nobody has INSERT, DELETE or direct status updates.
3. `private.resolve_integration_account(provider, external id)` (API role): up to two connected accounts. Exactly one means resolved. Two shops that connected the same provider account id mean the event is NOT delivered to either (stored unresolved). Fourth cross-shop read.
4. `private.accept_webhook_event(...)` (API role): the only way in. Checks the account belongs to that shop and provider and is connected, inserts with `on conflict do nothing`, returns `(event_id, inserted)`; a duplicate returns the first row with `inserted = false`.
5. `private.claim_webhook_events`, `complete_webhook_event`, `fail_webhook_event` (worker role): the processing state machine. Claim leases due, resolved events with `for update skip locked`; a lease that ran out counts as an attempt; after the maximum attempts (10) an event is `dead`; only the holder of the lease can complete or fail it. Nothing calls them yet (the worker is phase 18). Fifth cross-shop read.
6. `private.purge_webhook_payloads(days)` (worker role): blanks the payload of finished events older than the retention (default 90 days, never below 7); waiting events keep their payload.
7. Privacy: the table is in the data map with a handler (`webhook_events`) that exports and blanks payloads of events linked to a customer. Events not linked to a customer are covered by the 90 day purge only (brief item 142).
8. SQL test: `supabase/tests/webhooks.sql` (added to `run-all.sh`); the isolation suite registry has the new table.

## 30. Phase 18 as built: outbox and queue helpers (written, not run)

Migration 16 (`20261112120000_job_queue.sql`). One new table and nine narrow functions; pg-boss creates its own tables itself.

1. `private.outbox_events` (tenant table, `shop_id` not null, cascade on shop delete). Columns as in section 5 plus `thread_key` (rows of one shop with the same key never run together) and `locked_until` (the lease). Status `pending`, `processing`, `processed`, `failed`, `dead`; a row is `processing` if and only if it has a lease (check). `unique (shop_id, idempotency_key)`. The payload is a JSON object of at most 4 KB; the service also refuses nested values and strings over 100 characters, so message text and contact details cannot be written (ids and small flags only). Backend roles can only SELECT, and only the rows of the shop of their transaction.
2. `private.enqueue_outbox_event`: the only way in. The shop given must be the shop of the transaction (SQLSTATE 42501 otherwise), so the call belongs inside the business transaction. A repeated key returns the first row. Granted to `app_api` and `app_worker`.
3. `private.claim_outbox_events` (worker): leases due rows. At most `p_per_shop` rows of one shop run at once, rows are taken round robin across shops, one row per thread, event types in `p_exclude_types` are left pending (emergency AI switch), a lapsed lease counts as an attempt and the row is dead after the maximum. Claims are serialized with an advisory lock because the caps count rows another claimer could be taking. `complete_outbox_event` and `fail_outbox_event` work only inside a transaction of the row's own shop and only on a leased row. `purge_outbox_events` deletes processed rows after 30 days (minimum 7).
4. `private.list_dead_letters` (outbox and webhook events that gave up; ids, kind, count, short error, never a payload), `private.replay_dead_letter` (back to zero attempts; a webhook event with a blanked payload cannot be replayed), `private.queue_stats` (counts and oldest age per source and status, for the alerts). Worker role only. The admin phases decide how staff reach them; they must not be granted to the shop-scoped API role.
5. `private.shops_with_due_reservations` and `private.purge_request_keys` (brief item 87): seventh and eighth deliberate cross-shop reads, worker only, ids and a count.
6. Schema `pgboss`: created here, `usage` and `create` for `app_worker` only. pg-boss makes its tables when the worker first starts. The schema must NOT be in the list of schemas the Supabase data API exposes. Job data holds ids only.

Retention (section 5) is now enforced for the outbox (30 days after processing) and webhook payloads (90 days) by scheduled jobs.

## 31. Phase 19A as built: customers, conversations, messages (written, not run)

Migration 17 (`20261113120000_customers_conversations.sql`). Six tables, three triggers, one definer function and three foreign keys onto earlier tables. All tables are shop scoped (RLS `shop_id = private.current_shop_id()`), granted to `app_api` and `app_worker` only, never to the browser roles.

1. `customers`: name, phone (E.164 only), e-mail, language, `source` (`channel` or `merchant`), `anonymized_at`. One phone per shop (partial unique index). Never deleted: a deletion request blanks name, number and e-mail and sets `anonymized_at`; a check refuses personal data on an anonymized row and a trigger refuses any later change. The row stays so orders, consent proof and requests keep a valid link.
2. `customer_addresses`: at most 10 per customer (trigger), one default (partial unique index), country from the registry.
3. `channel_identities`: who a customer is on one channel. Unique (shop, channel_key, external_id). `channel_key` is an open key checked by pattern (new channel = data, not schema change).
4. `conversations`: ONE per channel identity. `status` (open, pending_merchant, closed, with `closed_at` matching), `ai_mode` (on, paused, human), `assigned_membership_id` (emptied when the member is removed), `unread_count`, `last_message_at`, `last_inbound_at` (start of the 24 hour window, phase 22). Deleting an identity deletes its conversation and messages (cascade): this is what erasure relies on.
5. `messages`: in and out, written once. Only `delivery_status`, `delivered_at`, `read_at`, `failed_reason` can change, and only forward (queued, sent, delivered, read; failed from queued or sent). Unique external message id per conversation (a provider retry is harmless), unique client key per conversation (a double tap sends once). `throttled` marks an incoming message over the soft limit: stored, but must not start the AI. A trigger on insert moves `last_message_at`, `last_inbound_at`, the unread count and re-opens a closed conversation, in the same statement.
6. `message_media`: metadata only (kind, mime, size, optional sha256, `storage_path` that must start with the shop id, transcript). `file_state` `stored` or `pending_delete`; a database transaction cannot delete a file, so erasure and expiry only mark the row and blank the transcript. No delete grant exists: the storage job of a later phase deletes the file and then the row.
7. `private.link_webhook_event_customer(event, customer)`: definer function for the worker. Sets `customer_id` on a provider event of the shop of the transaction, only if the customer is of the same shop and the event does not already name another customer. Closes the gap of brief item 142 once an adapter calls it.
8. Foreign keys now closed: `consent_records`, `data_requests` and `private.webhook_events` point at `customers (shop_id, id)`.

Differences from the design of section 6, on purpose: the media table is called `message_media` (the name the data map already used), the column `messages.expires_at` is not there (expiry follows the merchant's setting through the retention engine), conversations carry `channel_key` and `integration_account_id` so a reply knows which shop number to use, messages carry `client_key` and `throttled`. Every link between these tables is a composite (shop_id, id) key, so nothing can point into another shop.

Personal data map: all six tables are in `DATA_MAP` with a handler each (customers: `customers`; conversations and messages: `conversations`; media: `message_media`). Handlers run media first, then conversations, then customers.

### Live signals for the inbox (phase 20, migration 18)
No tenant table is readable by clients (the backend roles read them). Live updates therefore do NOT stream rows: triggers on `messages` (insert), `conversations` (insert, and update of status, AI mode, assignment, unread count, last message time) and `customers` (insert, update of name, phone, email, erasure) call `private.signal_inbox(shop, kind, id)`, which sends `{kind, id}` with `realtime.send` on the private channel `shop:<shop id>:inbox`. `private.can_listen_inbox(topic)` (used by the select policy on `realtime.messages`) accepts only that topic shape and only a signed-in member with `conversations.read`. There is no insert policy: clients cannot send. Sending is best effort (errors are swallowed so a business change always commits).

### Website chat widget (phase 21, migration 19)
One column, `shops.web_chat_enabled` (default false), and two definer functions, no table. `private.set_web_chat_enabled(shop, enabled)` is the switch (member with `integrations.manage`, human actor, active shop to turn on; returns the previous value). `private.public_web_chat_shop(slug)` is the only lookup of the public chat routes and answers only for a well formed slug of an active shop with the chat on. A visitor is not stored when the widget opens: the first message creates a customer (source `channel`), a channel identity (channel `web_chat`, external id = the visitor id inside the signed token) and a conversation through `recordInbound`, like every other channel.

### Media storage (phase 22F-1, migration 23)
A private bucket `customer-media` with no policy (only the service-role key reaches files). A message gets its `media_id` once (worker, incoming message). `message_media.file_state` is stored, pending_delete, deleted (forward only, `deleted` written by the system only); a media row is deleted only after its file is gone (a shop cascade is the exception). `private.list_shops_with_pending_media(after, limit)` lists shops with files to delete (worker only). Written, not run.

### Prompt versions and evaluation runs (phase 25A, migration 27)
Two tables and three functions. Written, not run.

- `prompt_versions`: `scope_type` (`platform` = the shared prompt of a task and agent kind, written by us; `shop` = a prompt of one shop, for example the instruction box), `shop_id`, `task`, `agent_kind`, `version` (numbered by a trigger per scope, shop, task and kind), `content` (up to 20000 characters), `content_hash` (sha256 of the UTF-8 text, set by a trigger, nobody writes it), `output_schema_key` (the name of the answer schema that code registers in 25B), `status`, `eval_run_id`, `approved_by`, `approved_at`, `activated_at`, `retired_at`, `retired_reason`, `previous_version_id`. Unique version per slot; at most one `active` per slot (partial unique index).
- States and the only legal moves: `draft` to `evaluating`; `evaluating` back to `draft`; `evaluating` to `approved`; `approved` to `active`; `retired` to `active` (rollback, only a version that was approved once); `approved` or `active` to `retired` (needs a reason). Everything else is refused (`CD036`). Text and schema key change only inside a draft; the identity never changes. The same list is in `shared/src/prompts.ts` and a backend guard test compares the two.
- The gate: `evaluating` to `approved` needs `eval_run_id` of a run that PASSED, belongs to this version and carries the hash of exactly this text (`CD035` otherwise), and an approver who is the signed-in person and holds `ai.approve` in the shop (platform rows: an active row in `private.admin_users`). Activation retires the old active version of the slot in the same statement (`replaced`); a rollback retires the bad one (`rolled_back`). `previous_version_id` remembers what was active before.
- `prompt_eval_runs`: one row per evaluation against a fixed evaluation set that lives in code (key and hash stored here, threshold in thousandths). Only a background job (the worker) creates a row and writes its one result (`pending` to `passed`, `failed` or `error`); a finished row is frozen. A pass needs `cases_total > 0`, a score at or over the threshold and a finish time (table check). The API role can only read runs, so no human request can mark a run as passed.
- Who may write: prompt versions only a human-authenticated request (`app.actor_type = user`) or the migration owner role; never an agent, never the worker. Platform rows are invisible to every backend role (policies pin shop scope); the shared prompts are read only through `private.ai_get_active_prompts(shop, task, kind)` (worker only, fail closed on a foreign shop or a wrong shop and kind pairing). Honest limit: the owner role and the SQL editor can write platform rows (that is how the first shared prompt is seeded before the admin panel exists), but the same state rules and the same gate apply to them.
- Not here (25B): the human routes, the evaluation runner, structured output schemas and validation, the gateway's prompt version check, audit rows for each move. Data map: both tables `shop_cascade`; no delete grant for any role.

### Prompt versions on the run row (phase 25B, migration 28)
`ai_runs` gets `shared_prompt_id` and `shop_prompt_id` (the prompt versions that answered; no foreign key, because shared rows are invisible to the backend roles), `is_repair` (the one repair attempt after an answer that failed validation) and the status `no_prompt` (no active shared prompt, a failed lookup, or a prompt that names another answer format). Still ids and codes only, no text. Written, not run.

### Product aliases (phase 27-1, migration 29)
`product_aliases`: the shop's own words for a product or one variant (`alias`, `language_code`, `source` merchant or learned, `status` active or archived). Tenant table: row security by current shop, no client access, no delete grant, human actor only. A composite foreign key (shop, product, variant) stops an alias from naming a variant of another product or shop. Unique per target ignoring case. Data map: `shop_cascade`, no personal data. No trigram index: matching scores in code over the shop's active variants (brief item 284); an index is the next step if catalogs grow.

## Audio price and audio length (phase 31A, migration 20261122120000_ai_audio.sql)

1. `ai_models.audio_per_minute_micro` (bigint, null allowed, never negative): micro-units of the model's currency for one minute of audio. Null means the model has no audio price; the gateway refuses an audio call to such a model before any money is spent. The table still has no grants to the backend roles; it is read only through definer functions.
2. `ai_runs.audio_seconds` (int, default 0, 0 to 86400): the audio length the cost was computed from, an ESTIMATE from the file size. Still codes and numbers only: no audio, no transcript, no provider text.
3. `private.ai_get_price` now also returns `audio_per_minute_micro`. New `private.ai_get_audio_route(name)`: a route whose primary model is active, has an enabled provider and `supports_audio`; a fallback that cannot hear becomes null. Definer, empty search path, execute for `app_worker` only. Audio models need not support structured output, which is why the text function `ai_get_route` is not used for them.
4. Seeds: none. The owner adds the audio model row (with a price he has checked) and the route row by hand, as for text models (brief item 258).

## Image analysis column (phase 32B, migration 20261122130000_image_analysis.sql)

`public.message_media.analysis jsonb` (null, or one JSON object of at most 4096 bytes): the settled result of image understanding for one customer picture (kind, confidence in thousandths, legible, a short summary, the payment hint fields, the amount in minor units, needs_merchant). Written once by `app_worker` only (column grant; `app_api` has no grant) and only while `file_state = 'stored'`. It is personal data: erasure and chat expiry set it to null, and the data map lists it. No new table, no new policy; the row keeps its shop scoping and its registry entry (`clientRead` false). The API does not return it yet (phase 32C). Not applied to any database.

## Agent run records (phase 33A-1, migration 20261122150000_ai_agent_runs.sql)

Two tenant tables written only by the backend (actor `system` for a job or `ai` for an agent run, never `user`), read by the API for the shop. The tool executor of 33A-2 writes `ai_tool_calls` and updates the tool call counter; the loop of 33A-3 will write the runs. Codes, numbers and ids only.

1. `ai_agent_runs`: one row per run of an agent. Columns: `agent_id`, `scope_type`, `shop_id`, `agent_kind` (copied from the agent and checked by a trigger), `trigger_type` (`customer_message`, `merchant_message`, `schedule`, `event`, `manual`), `trigger_ref`, `thread_key`, `principal_user_id`, `status` (`running`, `succeeded`, `stopped`, `failed`), `end_reason` (a code), `steps`, `tool_calls`, `input_tokens`, `output_tokens`, `cost_micros`, `attempts`, `last_attempt_at`, `correlation_id`, `started_at`, `ended_at`. (Observability, 33A-3b-1: duration is `ended_at - started_at`, failure category is `end_reason`, budget use is `cost_micros`, retry history is `attempts`.)
2. Rules: a run starts `running` with nothing counted and only for an `active` agent; the worker may update only status, end reason, counters and end time, counters never go down, and a finished run never changes. One trigger starts one run (`unique (agent_id, trigger_type, trigger_ref)`); one thread has one running run (`unique (agent_id, thread_key) where running`). Hard ceiling of 100 steps and 100 tool calls in a check, whatever the configured bounds are. There is no parent column: a run cannot start another run.
3. `ai_tool_calls`: one row per tool call, append only. Columns: `run_id`, `seq`, `agent_id`, `scope_type`, `shop_id`, `tool_key`, `risk_class` (`read`, `draft`, `bounded_write`, `sensitive`; `forbidden` is never recorded), `input_hash` (sha256 hex), `input_redacted` (object up to 4096 bytes, redacted by code), `outcome` (`executed`, `refused`, `proposed`, `failed`), `refusal_reason` (a code, required for `refused` and `failed`, empty otherwise), `proposal_id` (no foreign key until 33C), `idempotency_key`.
3a. Rules: numbers run 1, 2, 3 without gaps (trigger), only into a running run of the same agent and shop, `unique (run_id, seq)` and `unique (agent_id, idempotency_key)` so a repeated call after a crash is found by its key and not run twice.
4. Row security: shop rows of the shop in the transaction only; platform rows are invisible to both backend roles. No DELETE for anyone, no UPDATE on tool calls. Rows go with the shop.
5. Personal data: `ai_tool_calls.input_redacted` is a copy of the tool input made by code (ids, numbers and codes, never free customer text; a long string is cut to a marker), so the data map (33B-1) lists NO personal column for it. If a later tool needs free text in its input, that tool must say so and the data map entry changes. Checks: `supabase/tests/ai_agent_runs.sql` (never run).

## Assistant threads (phase 33B-1, migration 20261130120000_ai_assistant_threads.sql)

Two tenant tables for the chat of the merchant assistant, and one helper function. Written without a database, NOT run.

1. `ai_assistant_threads`: one conversation of ONE person with the assistant of ONE shop. Columns: `shop_id`, `agent_id` (the `merchant_assistant` of that shop, checked by a trigger), `user_id` (the owner), `title` (nullable, 120 characters), `status` (`open`, `archived`), `created_at`. A thread is PRIVATE to its owner: the API policy requires `user_id = current user`, so no other member of the shop, not even an owner of the shop, can read it. The worker may read the threads of the shop of its transaction (it needs them to run a turn) and nothing else.
2. `ai_assistant_messages`: `thread_id`, `shop_id` (copied from the thread and checked), `seq` (1, 2, 3 without gaps, trigger), `role` (`user`, `assistant`), `text` (1 to 4000 characters, text only), `run_id` (the run that answered, assistant rows only), `client_key` (user rows only, `unique (thread_id, client_key)` so a repeated send is one message), `created_at`. Append only: no update and no delete for anyone (rows go with the thread or the shop). `unique (run_id)` where not null: a run answers once.
3. Who writes: a thread and a user message by the API, as the signed-in owner, who must still be an ACTIVE member of the shop with `ai.use` (trigger, through `private.member_permissions`). An assistant message by the backend only (actor `system` or `ai`), never by a user. A closed (`archived`) thread takes no more messages. The owner may rename, archive and delete a thread; the API can change only `title` and `status` (column grant), and deleting a thread deletes its messages.
4. `private.member_permissions(shop, user)`: security definer, empty search path. Returns the permission keys of an ACTIVE member of that shop, an empty list for a member whose role has none, and NULL for a person who is not an active member. Granted to the API and worker roles only. It is how a merchant run knows what the person may do (the worker has no right on the membership tables).
5. Personal data: the text of a message and the title can describe what a team member asked and can quote shop figures or customer names that the assistant read with the member's permissions. The data map lists both tables with subject `member`, erased with the shop, and flags that the account closure flow (not built) must remove a member's threads. Checks: `supabase/tests/ai_assistant_threads.sql` (never run).

## Shop profile read for the merchant assistant (phase 33B-2, migration 20261201120000_ai_shop_context.sql)

One function, no table. Written without a database, NOT run. The worker has no right on `public.shops`; the shop context of an assistant run (docs/05 section 7.1h) needs the profile of the shop of its transaction.

1. `private.ai_shop_profile()`: security definer, empty search path, NO argument. It reads `private.current_shop_id()` (set by the job's transaction) and returns at most one row: `name`, `business_country`, `default_language`, `default_currency`, `timezone`, `status`. No slug, creator, catalog switch or time stamp.
2. Rights: revoked from public, executable by `app_worker` only (not by `app_api`, `anon`, `authenticated`). With no shop in the transaction it returns no row.
3. The other context reads (settings, languages, product counts, conversation counts) use rights the worker already has. No data of customers is read.

## Assistant memory (phase 33B-3c, migration 20261201130000_ai_memory_items.sql)

Table `ai_memory_items` (shop scope): `id`, `shop_id` (cascade), `scope_type` (only `shop`), `kind`, `content` (3 to 500 characters), `source` (only `human`), `created_by`, `created_at`, `expires_at` (default 12 months). Checks: no email, no 9 digit run (separators removed), no 32 character token; unique `(shop_id, md5(content))`. Guard: an insert is written by a person as themselves, an active member with `ai.manage`, and refused at 100 items that have not expired (code `CD036`; `CD030` not as themselves, `CD033` no `ai.manage`). Rights: `app_api` select, insert, delete and update of `kind`, `content`, `expires_at` only; `app_worker` select only; nobody else. Row security by `shop_id`; update and delete also need `ai.manage`. No `deleted_at`: deletes are hard. Data map: subject `shop`, no personal column. Not run on a database.

## Action proposals (phase 33C-1, migration 20261203120000_ai_action_proposals.sql)

Table `ai_action_proposals` (shop scope): `id`, `shop_id`, `agent_id`, `run_id`, `tool_key`, `input` (jsonb object, at most 4096 bytes), `summary` (1 to 500 characters, written by the backend), `evidence` (array of at most 20 ids), `status` (proposed, approved, rejected, expired, executing, executed, failed, cancelled), `status_reason` (a code, only when failed), `decided_by`, `decided_at`, `executed_at`, `expires_at` (default 24 hours), `created_at`. Insert guard: backend only (`system` or `ai`), state `proposed`, agent and run of the same shop (`CD050`, `CD051`). Update guard: only the state, reason, decision and execution time change (`CD052`); the transition table (`CD053`); a decision only by a person as themselves with `ai.approve`, before the expiry, the rest only by the backend (`CD054`, `CD055`). Rights: `app_api` select and update of four columns; `app_worker` select, insert and update of three columns; nobody deletes. `ai_tool_calls.proposal_id` has a deferred foreign key (`on delete set null`). Not run on a database.

## Platform costs and stored reports (phase 89, old name 33D-1, migration 20261204120000_platform_reports_costs.sql)

Written, not run. Two platform tables (no `shop_id`), registered as kind `platform` in the isolation registry, with `RLS` on and NO grant to any backend role (like `private.admin_users`).

1. `platform_cost_entries` (docs/05 section 9.7 item 4, decision D14): `period_month` (first day), `category`, `vendor`, `amount_minor`, `currency`, `note`, `entered_by`, `entered_at`, `superseded_by`. A guard trigger accepts only a PERSON (`app.actor_type = 'user'`; missing or unknown is refused) who names themselves in `entered_by`; a figure is never changed; a correction adds a row and marks the old one superseded once, by a newer, different row; delete and truncate are refused (CD064). NO write path exists yet: nothing is granted and no function writes it. Which staff may enter costs, and the sign-in that proves it, come with the admin phases (brief item 410).
2. `platform_reports`: `kind`, `period_start`, `period_end`, `tables` (an object, at most 256 KB, the figures the backend built), `narrative` and `narrative_checked` (checked only when the consistency check accepted it), `delivered_at`, `created_by_agent_id` (the platform `company_assistant` agent, or none), and `created_at` (deviation from the list above: the 12 month retention needs it). One report per kind and period. A new row holds only its figures; the narrative and the delivery are set once; the figures never change; a report may be deleted only after 12 months (the purge job comes with the report job).
3. The report job writes through three functions, `private.store_platform_report`, `finish_platform_report` and `mark_platform_report_delivered`: security definer, empty search path, the actor must be `system`, execute right for `app_worker` only. `store_platform_report` is idempotent: a second call for the same kind and period returns the first report and says `created = false`.
4. Not in this migration: the `platform_ops` views, the rights of `app_platform_ai`, the report builders, the job, the email and the admin routes (later parts of 33D).
5. Checks: `supabase/tests/platform_reports_costs.sql` (not run), the registry block of `isolation_suite.sql`, `backend/src/modules/ai/platform-reports.migration.guard.test.ts`, the data map entries (`public.platform_cost_entries`, `public.platform_reports` with a 365 day retention).

## Platform ops views (phase 90, old name 33D part 2, migration 20261204130000_platform_ops_views.sql)

Written, not run. The minimal set of `platform_ops` views of docs/05 section 9.7, all class A (counts, sums, tokens, cost estimates, durations, states, ages). Never a message, customer, order, payment, product, phone, email, payload, free-text reason or note, or the person who entered a cost.

1. Views (all `security_barrier`, UTC days): `ai_usage_daily` (runs, shops counted, attempts, repairs, tokens, audio seconds, cost estimate, average and 95th percentile duration, by agent kind, status, provider, model, route used, currency; this is also the provider health: status, provider, model and route columns), `ai_cost_by_shop_daily` (the only view with a shop id per row, for cost and failure figures), `agent_runs_daily` (by scope, agent kind, trigger, status, end reason; the end reason shows the bounds that were hit), `ai_budgets_state`, `ai_kill_switches_state` (state and time, not the reason or who set it), `job_queue_state` (events, retries, oldest age by event type and state), `webhook_event_state` (the same by provider), `cost_entries_current` (only the current row of each hand-entered cost; no note, no person).
2. Rights: `app_platform_ai` has SELECT on exactly these eight views and nothing else; no other role has any right on them. The role still has no right on any table or sequence and no usage on `private`, `auth`, `storage` or `realtime`. A view runs with the rights of its owner, so the role reads the aggregate and never the table under it; this relies on the owner bypassing row security (the migration role of Supabase does).
3. Not built: the usage meters (the table does not exist yet), `platform_agg` (phase 53A), integration health. Company AI runs of the platform itself cannot be recorded in `ai_runs` today (its `shop_id` is required): the platform agent path (phase 92) must decide where they are written.
4. Checks: `supabase/tests/platform_ops_views.sql` (not run; section 1 is the enumeration test of docs/05 section 21: every table, view and sequence of the database is checked one by one for the platform AI role), `backend/src/modules/ai/platform-ops-views.migration.guard.test.ts`.

## Platform report builders (phase 91, old name 33D part 3, no migration)

Code only: `backend/src/modules/ai/platform-reports/`. It reads the eight `platform_ops` views (fixed SELECTs, period as parameters, at most 20,000 rows per view) and builds the `tables` object that phase 93 stores in `platform_reports`.

- Shape: `{version: 1, kind, period: {start, end}, generated_at, notes[], sections[]}`; a section is `{key, title, basis, columns[], rows[][], truncated}`. `basis` is `period_figures`, `estimate` (AI cost from token counts times a price table), `entered_by_hand` (from `platform_cost_entries`) or `snapshot_now` (queue, webhooks, switches and budgets as they stand when the report is made). Stored size stays under 200 KB (the column allows 256 KB).
- Rules: money is never added across currencies; hand-entered costs are never merged into the AI estimate; distinct shops come from the per-shop view; percentiles are not merged over days; a view over the row limit, an oversized report or a figure that is not a safe whole number makes the report fail instead of giving partial figures.
- Not here: the model narrative and its consistency check (phase 92), the schedule, email, alert and purge (phase 93), the admin routes (phase 94). Costs of the platform Company AI itself are not in the figures until phase 92 decides where its runs are recorded.

## Platform AI runs (phase 92, old name 33D part 4a, migration 20261205120000_platform_ai_runs.sql)

The platform Company AI has no shop, and `ai_runs.shop_id` is required, so its AI calls get their own table.

- `platform_ai_runs`: same figures as `ai_runs` (route, status, provider, model, route used, attempts, tokens, cost estimate, currency, duration, error code) plus the agent id; no shop, no prompt, no answer. Closed to every backend role (no grant, no policy). Append only; a delete only after 12 months (the purge comes with phase 95).
- `private.record_platform_ai_run(...)`: the only write path. Security definer, actor `system` or `ai`, the agent must be the platform `company_assistant`, granted to `app_worker` only.
- `private.ai_platform_budget_check(kind)`: the platform twin of `ai_budget_check`. Platform budget rows only; no row means refused; only USD cost is counted (the platform budget currency is USD, to be confirmed by the owner); granted to `app_worker` only.
- Platform kill switch: `private.ai_is_blocked(null, 'company_assistant', null)` (migration 6), unchanged.
- `platform_ops.ai_usage_daily` now also holds the platform calls (agent kind `company_assistant`, shops 0), so the cost and usage reports include them. `ai_cost_by_shop_daily` stays shop only.
- Not here: the gateway path that uses these (phase 93, below) and the narrative (phase 94).

## Platform gateway (phase 93, old name 33D part 4b, migration 20261205130000_platform_gateway.sql)

What the AI gateway needs so that a platform call is no longer refused. Migration 41 is left as it was; this one is forward-only.

- `platform_ai_runs.status` also accepts `no_prompt` (a prompt call with no active shared prompt is refused and recorded, as for a shop). The old status check is found by what it says and replaced by `platform_ai_runs_status_list`.
- `private.ai_platform_limits(agent)`: the platform twin of the budget read behind the estimate check. Returns the smallest `max_run_micros` and the smallest USD amount left in any period of the platform budget rows (never below 0). Returns null when the actor is not `system` or `ai`, or when the agent is not the platform `company_assistant`: a call with a made-up agent id is refused before it costs money, because a call that cannot be written to `platform_ai_runs` is a call the budget cannot see. Security definer, empty search path, stable, granted to `app_worker` only.
- No table, view, policy or grant on a table changed.

## Platform report job (phase 95, old name 33D part 6, migration 20261205140000_platform_report_job.sql)

What the nightly report job needs. Forward-only; no table, view, policy, trigger or grant on a table changed.

- `app_platform_ai` is granted to `app_worker` (PostgreSQL 16 and later: `with inherit false, set true`; older: a plain grant). The worker only ever uses it as `set local role app_platform_ai` inside a transaction to read the eight `platform_ops` views. The role stays nologin, noinherit, nosuper, nobypassrls.
- `private.platform_report_agent()`: the id of the platform `company_assistant` agent while its status is `active`, else null. System actor only.
- `private.platform_reports_to_deliver(days, limit)`: reports with `delivered_at` null created in the last 1 to 31 days, oldest first, 1 to 50 rows, with their figures and narrative. System actor only; bad arguments are `CD067`. Marking is `private.mark_platform_report_delivered` (migration 39).
- `private.purge_platform_reports()` and `private.purge_platform_ai_runs()`: delete rows older than 12 months and return the count. System actor only. The guard triggers of migrations 39 and 41 still refuse a younger row.
- All four are `security definer`, empty search path, `execute` for `app_worker` only.

## Platform admin API (phase 96, old name 33D part 7, migration 20261205150000_platform_admin_api.sql)

Forward-only; no table, view, policy, trigger or grant on a table changed. Seven definer functions, empty search path, `execute` for `app_api` only (the helper for nobody). The actor must be a person (`app.actor_type` user, `app.user_id` set).

- `private.platform_admin_role()`: the role from `private.admin_users` while `status` is `active` and `mfa_enrolled` is true, else null.
- `private.platform_admin_require(roles[])`: internal helper, raises `CD070` when the role is not in the list.
- `private.admin_list_platform_reports(kind, limit, before)` and `private.admin_get_platform_report(id)`: finance, engineer, super_admin. `CD067` bad arguments, `CD071` not found.
- `private.admin_list_platform_costs(month, include_old)`, `private.admin_enter_platform_cost(...)`, `private.admin_correct_platform_cost(old, ...)`: finance, super_admin. The entering person is `app.user_id`. A correction locks the old row, inserts the new one and marks the old one superseded (`CD072` if it already was).

## Orders (phase 99, old name 34 part 2, migration 20261205160000_orders.sql)

Tables of section 8, built as designed, with these exact rules. The same tables are in the isolation registry (tenant) and the data map.

- `orders`: `order_number` per shop, assigned by the trigger; `status` check list; `total = subtotal - discount + delivery_fee + tax` and `discount <= subtotal`; `version`; `unique (shop_id, idempotency_key)`; foreign keys `(shop_id, customer_id)` (restrict) and `(shop_id, conversation_id)` (set null when the conversation is erased).
- `order_items`: `line_total = unit_price * quantity`, `quantity > 0`; no foreign key on `variant_id`; written only while the order is a draft (row policies).
- `order_events`: append only; written by the definer trigger `private.orders_log`; no backend role has INSERT, UPDATE or DELETE.
- Trigger `private.orders_guard` (compared with `shared/src/orders/states.ts` by a test): the moves of docs/02 section 8; finished orders closed; the AI never changes a status; a cancellation needs a reason; approval needs a person with `orders.approve` and is recorded by the trigger; money, address and customer snapshot frozen after `draft`; identity fixed; every change adds 1 to `version`. Error codes `CD080` to `CD090`.
- Erasure: with `app.privacy_request` on, only the customer snapshot and the address may change, and only to `{}`.
- Rights: `app_api` and `app_worker` read and insert orders and update a short list of columns (not `approved_by`, `approved_at`, `order_number`, identity); no delete; events read only.

