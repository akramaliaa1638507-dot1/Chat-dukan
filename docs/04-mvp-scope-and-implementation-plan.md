# 04 MVP scope, implementation plan and code readiness

Status: proposal for the owner to approve. Phase numbers refer to the phase table in PROJECT-BRIEF.md section 8.

## 1. MVP definition: Pakistan launch

Goal: a Pakistani merchant signs up, connects WhatsApp, loads products, and the AI takes orders from customers, with the merchant approving what needs approval, COD as the main payment, delivery by own rider, and the merchant paying ChatDukan a subscription. Safe, tested and observable.

### In the MVP (launch critical)

| Area | Included | Phases |
|---|---|---|
| Foundation and security | monorepo and CI, registries (countries, languages, currencies), auth, shops, roles, RLS, MFA, audit, secrets encryption, rate limiting, tenant isolation tests, privacy basics | 2 to 9 |
| Merchant experience | onboarding wizard with defaults, settings, dashboard shell, Urdu and English UI with RTL | 10 to 12 |
| Catalog and stock | products and variants, CSV and Excel import, atomic inventory and reservations, public catalog link | 13 to 16 |
| Channels and events | webhook framework, queue and outbox, inbox, realtime, live chat widget, WhatsApp adapter, merchant notifications | 17 to 23 |
| AI | provider layer with fallback, prompt versions, extraction, matching, validation, replies, evaluation sets, merchant instructions, voice notes, image understanding, quotas and kill switch. Build order: 24, 25, 33, 33A (runtime), then 26 to 31, then 32 (before 36) | 24 to 33 |
| AI governance and autonomous systems (docs/05) | foundation: agent identities, tool registry, budgets, kill switches (8A); agent runtime core (33A); assistant threads and context (33B); Company AI early read-only reports on AI cost, usage and platform performance (33D); Merchant AI read-only insights on sales, revenue and payments plus refund recommendations (39A) | 8A, 33A, 33B, 33D, 39A (proposal) |
| Orders and payments | state machine, order creation transaction, payment states with manual review, first Pakistani gateway adapter (merchant's own account), refunds and returns with merchant approval | 34 to 38 |
| Delivery | merchant's own rider flow (39); database-driven courier foundation, built early because it needs no orders (40A) | 39, 40A |
| SaaS billing | plans and limits, Lemon Squeezy, Pakistani gateway and EasyPaisa manual approval, prepaid top-ups | 47 to 50 |
| Admin and operations | admin panel basics and support tools, observability, feature flags, load and security tests, backup and restore drill, launch checklist | 51 to 57 |

### After launch

Action proposals and approvals (33C, built just before 39B), Merchant AI bounded and approval actions including refund requests (39B), platform data layer (53A), Company AI reporting and automation (53B, 53C), controlled self-improvement (53D). Courier adapters, delivery jobs and booking recovery (40), the logistics exception agent (40B), Shopify (41), WooCommerce (42), Google Sheets (43), email (44), SMS (45), Instagram and Messenger (46), app store publishing (58), TikTok Shop, Apple Messages, Telegram, WeChat, VK (59 to 63), other countries (64 and later).

Note: the owner wants all channels and all ten countries in the DESIGN from day one. The design allows it (adapters, country packs, reference tables). Only enabling is sequenced.

## 2. Acceptance criteria (testable)

1. Isolation: with two shops, no API call, query, job, file path or realtime channel crosses shops (isolation suite green).
2. Orders: 100 concurrent requests for the last unit create exactly one accepted order; stock never negative; repeating the same confirmation creates one order.
3. Webhooks: every valid WhatsApp event is stored before the 200 response; duplicates create no second message or order; invalid signatures are rejected and never stored as events.
4. Payments: no order reaches paid or `confirmed` payment status from a customer message, screenshot or reference alone; COD is never `confirmed` before delivery and cash recording.
5. AI: on the evaluation set, no hallucinated price, stock or address reaches an order; ambiguous requests produce clarification; injection attempts do not cause actions. Thresholds are fixed when the first dataset exists.
6. Subscriptions: status changes only from verified provider events or admin-approved manual claims; failed payment follows `past_due`, `grace`, `expired` as designed.
7. Limits: an exhausted shop behaves as its setting says; usage and credit records are never double counted.
8. Recovery: a restore drill meets RPO and RTO targets (or the gap is recorded and accepted); killing the worker mid-job causes no duplicate order, payment or stock change.
9. Privacy: customer export and deletion work end to end; retention jobs delete expired media and messages.
10. Operations: every alert in doc 03 section 9 fires in a test; admin access without a support session is refused.
11. Languages: Urdu, Roman Urdu input and English tested in the AI evaluation; UI in Urdu is correct right to left.
12. Agent governance: no agent can change its own grants, level, budget, kill switch or prompt status (trigger and grants tested); every tool call is audited in the same transaction as its effect.
13. Scope isolation: with two shops, assistant runs, memory and proposals never cross; the Company AI database role is denied on every tenant and private table (test enumerates all tables).
14. Approvals: a sensitive action never runs without a human approval; stale data fails re-validation; double approval executes once.
15. Kill switch and budget: each scope stops within seconds of a switch (including the environment switch with the database unreachable); one scope's spending never reduces another scope's budget.
16. Aggregates (when 53A is built): cells below thresholds are suppressed and cannot be recovered by differencing on test fixtures.
17. Refunds: no agent path approves or executes a refund or changes payment state; an AI-created refund request cannot be approved by an AI actor or by `ai.approve` alone; AI request limits hold; execution after human approval runs once.
18. Early Company AI (33D): reports use class A data only, the Company AI role is denied on all tenant and private tables, narrative figures match backend figures.
19. Each split runtime phase (33A to 33D) passes its own fake-model test list before the next starts (docs/05 section 7.4).

## 3. Owner actions on the critical path (start early, lead times unknown)

These depend on external parties and cannot be sped up by code:

1. Choose the final product name, then register the company in Pakistan.
2. Meta business verification and WhatsApp partner (Embedded Signup) access: needs the registered company; typically the longest wait (verify current requirements).
3. Lemon Squeezy account and payout setup for a Pakistani company (verify eligibility).
4. Local gateway for our fees (Safepay, XPay or PayFast): apply, confirm they accept a SaaS business and offer auto-renewal.
5. Accounts: Supabase (paid plan for point-in-time recovery, verify), Railway, Vercel, domain, OpenAI, Anthropic, Google, Resend, Sentry, GitHub.
6. Template legal documents (terms, privacy policy) and tax number and bank account (brief 3.1).
7. Expo account now; Apple and Google developer accounts before phase 23 (push notifications need real device builds), not only at store submission.

## 4. Implementation sequence and why

1. Documents first (this phase), then tooling and registries, then auth, tenancy and RLS, then isolation tests. Reason: retrofitting RLS and tenant keys into an existing schema is the most dangerous migration; doing it first means every later table is born correct.
2. Reference tables before business tables so no enum or hard-coded country, channel or gateway enters the code.
3. Audit, secrets and rate limiting early, because every later feature depends on them.
4. Catalog, then inventory, then channels, queue and AI, then orders and payments. Reason: the AI can only be tested against a real catalog and the order service.
5. Billing after the core loop works, but before launch.
6. Mobile: built in every phase together with backend and web (brief 3.10). Where a phase has no M, the report must give the reason.

Migration risks to manage: adding RLS or composite foreign keys late (avoided by order above); changing money representation (fixed now: minor units); partitioning large tables later (plan for `messages` and `audit_logs` by month, measure first); changing order or payment status lists (CHECK constraints plus the transition table, changed by migration with tests); splitting stock into locations later (key stays compatible, see doc 01 section 15).

## 5. Risk register (top items)

1. Cross-tenant leak: mitigated by RLS for all roles, isolation suite every phase, forged shop id tests.
2. Financial errors: DB constraints, idempotency, state machine triggers, reconciliation jobs.
3. Scope creep for a solo founder: sequencing in this document; adding a channel or country never changes core code.
4. External approvals delaying launch: channels switched on when approved; WhatsApp critical path started early.
5. AI quality in Roman Urdu and mixed language: evaluation set from real chats, glossary per shop, clarification over guessing, provider choice by test.
6. AI cost overrun: per-shop quotas, prepaid balances, kill switch, cost dashboards.
7. Payment fraud via screenshots: layered checks, merchant confirmation, gateway links preferred.
8. Provider terms changing (Meta, TikTok, Apple): adapters isolate changes; verify terms before each adapter.
9. Untested code from a sandbox without internet: every phase reports tested and untested honestly; CI and the owner run the real build.
10. Single point of failure in the owner: documentation in `docs/`, brief kept current, no secrets in chat.
11. Autonomous AI scope creep and safety: foundation first (8A, 33A, 33B), capabilities in separate phases, forbidden list in code, launch proposal keeps only 8A, 33A, 33B, 33D, 39A before launch (docs/05 section 19); cut order if time is short: memory in 33B, then 39A, then 33D.
12. Agent causes a cross-tenant leak or a wrong business action: scope-checked gateway, tenant RLS for tools, separate platform role, approvals, audit, kill switches.
13. Company AI exposes merchant data through aggregates: thresholds, suppression, no ad hoc queries (docs/05 section 9.3); thresholds need owner and legal review.

## 6. Code generation readiness (deliverable 7 preparation)

### 6.1 Planned PostgreSQL DDL (migrations, written in later phases)

Order of Supabase CLI migration files, each with RLS, grants and tests in the same phase:

1. `0001_extensions_and_schemas` (pgcrypto or gen_random_uuid, pg_trgm, `private` schema, roles)
2. `0002_reference_tables` (countries, languages, currencies, channels, providers, couriers, ai tables, `country_capabilities`, permissions)
3. `0003_identity_and_tenancy` (profiles, shops, settings, roles, memberships, invitations, counters, helper functions, tenant policies)
4. `0004_audit_and_secrets` (audit_logs, support_sessions, integration tables, credentials)
5. `0005_events_and_queue` (webhook_events, outbox_events, external_refs, sync state)
6. `0006_catalog_and_inventory`
7. `0007_customers_conversations_messages_media`
8. `0008_orders` (with CHECKs, transition table and trigger)
9. `0009_payments_refunds_returns`
10. `0010_delivery`
11. `0011_billing_usage_credits`
12a. `0012a_ai_governance` (phase 8A, see docs/01 section 17)
12. `0012_ai_runs_prompts_consent_privacy`
13. `0013_feature_flags_notifications`

### 6.2 Planned Express implementation layout (backend)

```
backend/src/
  app.ts                 Express 5 app, middleware order, error handler
  server.ts / worker.ts  two entry points (API and background worker)
  config/                env parsing with Zod, product name in one place
  platform/              db (pool, tx helper with set_config), logger, errors, idempotency, rate limit, crypto
  modules/
    identity/ shops/ catalog/ inventory/ conversations/ channels/
    ai/ (gateway, runtime, tools, agents, memory, proposals) orders/ payments/ delivery/ integrations/ billing/
    notifications/ admin/ audit/ privacy/
      (each: routes.ts, service.ts, repo.ts, schemas.ts via shared, events.ts, tests/)
  adapters/
    channels/ payments/ billing/ couriers/ commerce/ ai/    (one folder per provider, shared interfaces and contract tests)
  jobs/                  pg-boss handlers, outbox dispatcher, expiry, reconciliation, retention
  webhooks/              raw-body ingestion framework
```

Rules: routes call services; services call repos inside a transaction helper that sets `app.shop_id`; no module reads another module's tables; adapters never touch the database.

### 6.3 Readiness checklist

| Item | State |
|---|---|
| Owner decisions captured in the brief | Ready |
| Database design | Drafted (this phase), awaits owner approval |
| API and event contracts | Drafted, awaits approval |
| Security and operations plan | Drafted, awaits approval |
| Provider facts (headers, limits, terms) | NOT verified; verified per adapter phase |
| Final product name, company, Meta verification | Open (owner) |
| Pakistani gateway choice | Open (verify) |
| Default AI model | Open (after evaluation) |
| AI governance and both autonomous systems | Designed in docs/05 (draft, awaits owner approval); nothing implemented |
| Legal review | Deferred by owner; Pakistan basics before first paying customer |

Phase 2 can start as soon as the owner approves these four documents (or lists changes).

## 7. Decisions needed from the owner (short list)

Each has a default; if the owner does not answer, the default is used and recorded in the brief.

1. Stock reduction timing: default at dispatch (`fulfilling`). Alternative: at delivery.
2. Reservation hold times: defaults COD 24 hours, gateway link 30 minutes, manual review 24 hours.
3. Auto-order value limit: each merchant sets it in onboarding; default suggested in the wizard is a modest amount per country (to be set in the country pack).
4. Order status disclosure: only inside a conversation linked to the customer, otherwise a phone code check.
5. Voice notes in launch scope: default yes.
6. Mobile approach: DECIDED. Backend, web and mobile in the same phase (brief 3.10).
7. Retention defaults as in doc 03 section 8.
8. AI architecture decisions D1 to D14 in docs/05 section 20 (each has a default).
