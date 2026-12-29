# 03 Security and operations plan

Status: design only. Nothing here has been implemented, run or tested. Provider and legal statements need verification. This document is not legal advice; legal review is a separate step (brief 3.1).

## 1. Assets, actors, main threats

Assets: merchant and customer data (messages, phones, addresses, orders), payment records, integration tokens, AI provider keys, billing data, audit trail.
Actors: merchants and staff, customers (untrusted), our admin team, providers (webhooks), attackers, curious tenants.
Main threats, in priority order:
1. One shop reading or changing another shop's data.
2. Wrong money or stock: duplicate orders, double stock deduction, fake payment confirmation.
3. Stolen integration tokens or admin credentials.
4. Prompt injection or abuse of AI to cause actions or leak data.
5. Forged or replayed webhooks.
6. Data loss or long downtime.
7. Abuse: spam, scraping, cost attacks (burning AI budget).

## 2. Authentication

1. Supabase Auth for users. The API validates JWT signature, expiry, audience and that the user exists and is not disabled.
2. Email verification required before a shop can be activated. Password reset by email link with short expiry and single use (phase 5).
3. MFA: mandatory for our admin team (no admin session without it), optional for merchants, recommended for owners. Step-up MFA for sensitive actions (change owner, rotate credentials, large refund approval) is a later enhancement.
4. Sessions: short access tokens, refresh handled by Supabase; mobile stores tokens in secure storage (Expo SecureStore), never in plain storage.
5. Brute force protection: rate limits per IP and per account on login and reset endpoints; generic error messages.
6. Owner transfer and last-owner protection: a shop cannot be left without an owner.

## 3. Authorization

1. Permission keys (initial): `shop.read`, `settings.write`, `members.manage`, `roles.manage`, `catalog.read`, `catalog.write`, `inventory.read`, `inventory.adjust`, `conversations.read`, `messages.send`, `conversations.assign`, `orders.read`, `orders.create`, `orders.approve`, `orders.cancel`, `payments.read`, `payments.review`, `refunds.approve`, `delivery.read`, `delivery.update`, `delivery.assign`, `integrations.manage`, `ai.manage`, `billing.read`, `billing.manage`, `privacy.manage`, `audit.read`.
2. System roles are bundles: `owner` (all), `admin` (all except ownership transfer and billing ownership), `staff` (conversations, orders read/create, catalog read), `rider` (assigned deliveries only). Custom roles pick any permission subset. Roles and permissions are data (`roles`, `role_permissions`), not code.
3. Enforcement points, all three required: (a) API middleware checks the permission for the route, (b) service layer re-checks for non-HTTP callers (jobs), (c) RLS limits what a member can even read.
4. A client-supplied `shop_id` is only a hint; the membership lookup decides (doc 02, section 1).
5. Admin staff use a separate identity table and API. Staff roles: `support`, `finance`, `engineer`, `super_admin`, with narrower permissions than owners. Access to a shop's customer content needs a `support_session` with a reason and a short expiry, and every action is audited.

## 4. Row Level Security strategy

1. Database roles: `anon` (no access to tenant tables), `authenticated` (members, SELECT only on allowed tables), `app_api`, `app_worker` (NOBYPASSRLS, subject to the same tenant policies), `app_admin` (narrow, audited, only for the admin API), migration role (only in CI deploy).
2. Every tenant table: `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`.
3. Client policies: `using (private.is_member(shop_id) and private.has_permission(shop_id, '<perm>'))`. Helper functions are `SECURITY DEFINER`, with a fixed `search_path`, owned by a restricted role, and read only memberships and role tables.
4. Backend policies: `using (shop_id = nullif(current_setting('app.shop_id', true), '')::uuid)`. If the setting is missing, no rows match (fail closed). The API opens each request transaction and runs `select set_config('app.shop_id', $1, true)` (transaction local, safe with transaction-mode connection pooling). Workers do the same from the job payload's shop id.
5. Grants: revoke everything from `public`, grant per role per table the minimum (client roles SELECT only; append-only tables get INSERT only for server roles).
6. `private` schema: no usage grant for client roles. Tables in `private` are not exposed through the Supabase API.
7. Storage: bucket paths start with `shop_id/`; storage policies check membership for that prefix. No public buckets except the explicit public catalog images (separate bucket, no personal data).
8. Migration guardrail in CI: a script fails the build if any table in `public` has RLS disabled or has no policy, or if a table has a `shop_id` column but no tenant-consistent FK.
9. Cross-tenant tests (section 14) run on every phase after they exist.

## 5. Secrets and key management

1. Integration tokens, gateway secrets, WhatsApp tokens: envelope encryption in `private.integration_credentials`. A random data key encrypts each secret (AES-256-GCM, unique nonce); data keys are wrapped by a master key identified by `key_id` and `key_version`.
2. Master key storage: initially as a protected environment secret in the deployment platform (Railway), never in the database or repository. When the business grows, move to a managed KMS (a decision for later; verify options). Access to the master key is limited to the API and worker services.
3. Rotation: master key rotation by adding a new version, re-wrapping data keys in a background job, then retiring the old version. Token rotation and revocation per integration from the dashboard; revoking sets `revoked_at` and stops all use immediately.
4. Redaction: structured logger and Sentry `beforeSend` strip authorization headers, tokens, secrets, phone numbers, emails, message text. Allow-list logging fields rather than deny-list.
5. Repository: Gitleaks in CI, secret scanning enabled on GitHub, `.env` never committed, `.env.example` only.
6. Environment separation: development, staging, production have separate Supabase projects, separate keys and separate provider apps/accounts. Production secrets are never used locally.
7. Supabase `service_role` key: server only, used by migrations and tightly scoped admin tasks, never shipped to web or mobile code.
8. Access auditing: reads of credentials and decryption events are counted and alerted when abnormal; changes to credentials write `audit_logs`.

## 6. API, webhook and input security

1. Webhook verification, replay window and durable acceptance as in doc 02, section 3. Constant-time signature comparison.
2. Helmet headers, strict CORS allow-list (our web origin only; mobile does not use cookies), body size limits, JSON only.
3. Zod validation on every input from the shared package; unknown fields rejected.
4. Rate limiting (express-rate-limit at start, Redis only if measurements show it is needed): per IP, per user, per shop, per provider; stricter on public catalog and auth.
5. SSRF protection for any server-side fetch (media download from providers): allow only provider hosts, block private IP ranges, cap size and time.
6. File handling: check MIME by content, size caps, store under `shop_id/` paths, never execute or render uploaded content on our origin; antivirus scanning is a later phase (record as open item).
7. Output safety: the web UI escapes message text; customer text is never rendered as HTML.
8. Dependency hygiene: Dependabot, `pnpm audit` in CI, lockfile committed, minimal dependencies.

## 7. AI-specific security

1. Treat all customer content, OCR and transcripts as hostile. Prompts separate instructions from data; model output is parsed against Zod schemas and then validated by the backend (doc 02, section 14).
2. Tool allow-list; the AI cannot confirm orders, approve payments, refund, change prices or settings.
3. Prompt-injection defenses: instruction hierarchy (platform rules above merchant instructions above customer text), refusal to reveal prompts or other customers' data, no cross-conversation memory, no tool results from one shop in another shop's context.
4. Data minimization to AI providers: send only what the task needs, no unrelated personal data; record which provider processed what. Provider data-processing terms must be reviewed per provider and per country (open item).
5. Budgets and kill switches: per-call, per-conversation and per-shop limits; global and per-shop AI kill switch available in the admin panel; automatic pause when cost anomalies are detected.
6. Evaluation sets (phase 29) include injection attempts, fake payment claims, price manipulation and cross-customer data requests; they run in CI before a prompt version is promoted.

## 8. Privacy and compliance (assessment, not a claim of compliance)

1. Data inventory: customer name, phone, email, address, messages, voice, images, payment screenshots, order history; merchant user data; provider tokens.
2. Roles: the merchant is typically the controller of its customers' data and ChatDukan acts as processor (assumption; legal review). Data processing terms with merchants and with sub-processors (Supabase, Railway, Vercel, AI providers, Resend, WhatsApp/Meta, Lemon Squeezy, Sentry) must be listed.
3. Consent: record consent for messaging opt-in where required by the channel and local rules (`consent_records`), and show the privacy notice to customers where needed.
4. Retention (defaults): chat messages 365 days (merchant can choose 90, 180, 365, 730), voice and images 90 days, webhook raw payloads 90 days, AI run text 30 days, orders and payments 7 years (assumption), audit logs 24 months minimum. Expiry jobs run daily and are tested.
5. Export and deletion: merchant-triggered customer export (ZIP or JSON) and deletion (anonymization) with a recorded `data_requests` row; shop closure runs the same flow. Financial records are retained with personal fields removed.
6. Cross-border and country issues to review before enabling each country: data localization or transfer limits (notably China and Russia), GDPR and UK GDPR for France and UK, local privacy laws in other target countries. Items requiring legal review are flagged in `countries.legal_review_status`; a country cannot be enabled while it is `pending`.
7. Customer privacy in messaging and email: never disclose order details only because the requester knows an email address, phone or order number. Order status requests are answered only inside a conversation whose channel identity is linked to that customer, or after a verification step (for example a code sent to the phone on the order). Inbound email follows the same rule.
8. Breach response: a documented runbook (detect, contain, assess, notify merchants and authorities where required, record). Notification deadlines differ by country and need legal confirmation.

## 9. Observability

1. Logs: Pino JSON with `request_id`, `shop_id`, `job_id`, route, status, duration; no personal data. Shipped to the hosting platform's log store first; a dedicated log service later if needed.
2. Errors: Sentry for web, API, worker and mobile, with scrubbing.
3. Metrics (initial list): webhook acceptance latency and rate by provider; queue depth, oldest job age, retry and dead-letter counts per job type; AI latency, tokens and cost per shop and model; order creation failures and invalid-transition attempts; inventory conflicts (`out_of_stock` at confirmation, reconciliation differences); payment reconciliation mismatches; external sync failures per integration; realtime connection counts and delivery errors; login failures; rate-limit hits.
4. Tracing: OpenTelemetry spans for webhook to job to AI to outbound send (phase 53 or later, after measurements justify it).
5. Alerts (starting thresholds, tuned later): webhook endpoint error rate above 2% for 5 minutes; oldest queued job above 5 minutes for customer replies; any dead-letter job; AI error rate above 10%; AI cost per shop above its daily cap; reconciliation mismatch above 0 for payments; database connection saturation above 80%; backup failure; credential decryption anomaly.
6. Per-tenant usage monitoring: dashboards and weekly reports of messages, AI cost, orders, errors per shop, to catch abuse and unprofitable usage early.

## 10. Backup, recovery, migrations

1. Targets (brief 3.11): RPO a few minutes (target 5 to 15 minutes), RTO 1 to 4 hours.
2. Mechanism: Supabase automatic backups plus point-in-time recovery (requires an appropriate paid plan; verify plan features before launch). Backups are encrypted by the platform; verify. Storage files are backed up separately (verify how).
3. Restore drills: restore production backup into a fresh project at least quarterly, and before launch; measure real RTO and RPO; record results in `docs/runbooks`. A backup that was never restored is not counted.
4. Migrations: forward-only SQL in `supabase/migrations`, reviewed in pull requests, applied to staging first. Use expand and contract: add columns or tables first, deploy code, backfill, then remove old structures in a later release. No long locking operations in peak hours; large backfills run in batches. A migration that changes RLS or constraints requires the isolation test suite to pass.
5. Deployment: protected `main` branch, CI must pass (typecheck, lint, tests, secret scan), preview deployments for web, staged rollout for the API (deploy, health check, rollback to the previous image). A green CI is not production readiness; post-deploy smoke checks are separate.
6. Interrupted jobs resume safely (idempotency everywhere, doc 02 section 7). Worker shutdown drains in-flight jobs.
7. Runbooks to write (phase 56): webhook failures, stuck queue, dead-letter replay, database restore, key compromise and rotation, AI provider outage and fallback, suspected cross-tenant leak, shop suspension, payment mismatch, provider rate limiting.
8. Incident response: severity levels, who is paged (initially the owner), status communication to merchants, post-incident review within a week.
9. Access reviews: quarterly review of admin staff, database roles, deployment platform members, provider app members; remove unused access.

## 11. Environments and topology

Development (local, Supabase local stack if available, otherwise a dev project), staging (production-like, test provider accounts), production. Services: web (Next.js on Vercel or Railway), API and worker (Railway, two services from one backend codebase with different start commands), Supabase (database, auth, realtime, storage), providers. API and worker scale independently; the worker's concurrency is configured per job type and per shop.

## 12. Performance and capacity (assumptions, to be measured)

1. Start small: one API instance, one worker instance, one database. Scale on measurements, not guesses.
2. Database: use the Supabase connection pooler in transaction mode for the API and worker; keep transactions under about 100 ms typical; no external calls inside transactions; indexes as in doc 01 section 14.
3. Express: request timeout 30 s for normal routes; webhook routes must answer in under 1 second typical; large work is queued.
4. Workers: concurrency per job type, per-shop concurrency cap, backpressure when the queue grows; AI jobs have their own concurrency limit tied to provider rate limits.
5. Provider quotas: track Meta messaging limits, template costs, Shopify and Woo API limits, AI provider rate limits per key; adapters implement backoff and report `rate_limited`.
6. Per-tenant fairness: per-shop rate limits and queue concurrency so one noisy shop cannot starve others.
7. Realtime: limit channels per client, drop to polling fallback on error.
8. Load test scenarios (phase 55, k6): (a) webhook burst: 50 messages per second for 10 minutes, all acknowledged within 1 second, none lost, duplicates ignored; (b) 100 concurrent orders for the same last unit: exactly one succeeds, stock never negative; (c) AI latency under provider slowdown: queue grows, customers get a safe fallback, no job lost; (d) 1,000 concurrent dashboard realtime connections; (e) 10 noisy shops plus 100 quiet ones: quiet shops keep normal latency; (f) failover: kill the worker mid-job and verify no duplicate order, payment or stock change. The numbers are starting points to be revised after the first real measurements.
9. Components that scale independently and when: worker (queue age rising), API (CPU or latency), database (CPU, connections, slow queries; first fix indexes and queries, then compute size, then read replicas), Redis introduced only if rate limiting or caching measurements justify it.

## 13. Feature flags and kill switches

Server-side only. Flags exist per country, per integration and per shop (for example `channel.tiktok_shop.enabled`). A disabled integration stops new jobs in the worker and rejects connect calls in the API. Kill switches: global AI, per-shop AI, per-provider webhook intake pause (events still stored), per-gateway payment creation.

## 14. Testing requirements

1. Unit tests (Vitest): pure logic, money math, state machines, validators.
2. Integration tests against a real PostgreSQL (local Supabase or a container): migrations, constraints, RLS, transactions.
3. Cross-tenant isolation suite (runs every phase from phase 8): with two shops and several roles, assert that shop A users, `app_api` and `app_worker` sessions scoped to A, jobs for A, storage paths of A and admin sessions without a support session can never read or write B's rows, files or jobs; attempts through every API route with a forged `shop_id` fail; missing `app.shop_id` returns no rows.
4. Concurrency tests: parallel orders for the same variant, parallel confirmations of the same order, parallel webhook duplicates, parallel stock expiry and cancellation.
5. Idempotency and retry tests: replay every webhook twice, crash the worker between steps, retry API calls with the same key.
6. Contract tests for every adapter and state machine (doc 02, section 17).
7. AI evaluation tests (phase 29): multilingual extraction (Roman Urdu, Urdu script, English, mixed, Arabic, French), ambiguous orders, clarification cases, incorrect AI output, prompt injection, fake payment claims. Pass thresholds are set when the first dataset exists.
8. End-to-end tests (Playwright for web; Maestro for mobile later): login, onboarding, product create, order approval, payment review.
9. Security tests: dependency audit, secret scan, a pre-launch penetration review (self-run checklist first, external review recommended before scaling).
10. Recovery tests: quarterly restore drill, and a replay of dead letters.
11. CI gates: typecheck, lint, unit and integration tests, isolation suite, secret scan, migration guardrail (RLS on every table).

## 15. Access and operations hygiene

1. Admin panel hardening: separate origin, MFA required, IP and device logging, no shared accounts, session timeouts, every action audited, support sessions expire.
2. Least privilege for deployment platforms, Supabase, Meta, Lemon Squeezy and gateway dashboards; use organization accounts, not personal ones, once the company exists.
3. Provider app secrets and webhook secrets stored per environment and rotated on staff changes.
4. Abuse handling: per-shop and per-customer message rate limits, spam detection later, merchant tools to block a customer.

## 16. Agent security (added in the AI architecture update; design only)

Section 7 stays valid for the customer-chat AI. The full agent security design is in docs/05 sections 4 to 15. Summary of the rules that every AI phase must keep:

1. Agents never receive a database connection, SQL, service keys, provider secrets or a way to change their own grants, autonomy level, budget, kill switch or prompt status. A database trigger and the absence of grants enforce this, not the prompt.
2. Effective permission is the intersection of agent grants, autonomy level and the triggering human's permissions.
3. The Company AI database role `app_platform_ai` has no access to tenant tables. It reads only `platform_ops` and `platform_agg`. Aggregates use minimum thresholds and re-identification safeguards (docs/05 section 9.3).
4. Sensitive actions are proposals approved by an authorized human; stale proposals are re-validated at execution. Money, refunds, credentials, roles, billing, suspension and deletion are human-only and have no agent executor.
5. Every agent action is audited in the same transaction as its effect.
6. Per-scope budgets and kill switches fail closed; an environment emergency switch works without the database or admin panel.
7. Self-improvement is proposal, evaluation, human approval, new version, rollback. Agents cannot edit the gates that judge them.

Revision 2 additions:
8. Money: agents may analyze money records and prepare refund recommendations or requests, but cannot approve or execute a refund or change a payment. Approval is a human with `refunds.approve` (`ai.approve` is not enough); execution is backend only. Payment proof content is not given to assistants by default.
9. Early Company AI (phase 33D) reads only class A views, with no grouping by attributes of small shop groups before the aggregation layer; the role-denial test over all tables must pass before it ships.
10. The runtime is delivered in four testable phases (33A to 33D); each must pass its isolation and refusal tests with a fake model before the next starts.

Additions to other sections of this document:
1. Section 3: new permissions `ai.use`, `ai.approve` (shop) and `platform_ai.use`, `platform_ai.approve`, `platform_ai.manage`, `platform_ai.killswitch` (platform). Not yet in the code or database seeds; added in phase 8A together with the seed-sync test.
2. Section 4: database roles gain `app_platform_ai`.
3. Section 9 alerts gain: AI cost per scope above its budget, agent run bound hits, spike of denied tool calls, any agent attempt to write a protected table, proposal execution failures.
4. Section 10 runbooks gain: runaway AI cost, suspected cross-scope leak by an agent, bad prompt activation (rollback), provider outage for assistants.
5. Section 14 tests gain the agent tests in docs/05 section 21, and the isolation suite (phase 8) gains agent and platform-role cases.
6. Section 13 kill switches gain scope, agent kind and tool levels and the environment emergency switch.

## 17. Phase 5 notes (account recovery and second factor; implemented in code, not yet run)

1. Section 2.2 (email verification) and 2.3 (second factor) are now implemented as described in docs/02 section 23. Enforcement points: Supabase "Confirm email" (setting) plus the API check on `email_confirmed_at` (second lock), and the API refusal of `aal1` tokens for accounts with a verified factor.
2. The API role `app_api` still has no access to the `auth` schema. The only door is `private.account_security(uuid)`: security definer, empty search_path, answers only for the user in `app.user_id`, returns two booleans, revoked from public, granted to `app_api` only. Guard tests are in `backend/src/db/seed-sync.test.ts`; behavior checks are in `supabase/tests/account_security.sql` (not run yet).
3. Cost: one extra small query per request (the profile check and the security check are two queries; they can be merged into one later if measurements ask for it).
4. Lockout risk (no TOTP recovery codes) is documented in docs/02 section 23 item 10 and is an open item for the owner.
5. Reset emails and confirmation emails are sent by Supabase's own mail service until our email provider is connected (phase 23 area). Supabase's default sender has very low hourly limits and is not for production; custom SMTP is an owner action before real users.
6. Admin MFA stays mandatory by design (docs/03 section 2); the API building block is `requireAal2()`, to be applied in phase 51. Until then there are no admin routes.

## 18. Phase 6 notes: audit, secrets and key management (written, not run)

1. Implemented as described in section 5, with code in `backend/src/secrets` and `backend/src/audit`. Encryption is AES-256-GCM through Node's built-in `crypto`; no new dependency was added.
2. Envelope: a random 32-byte data key per secret and a fresh 12-byte nonce for the secret; the data key is wrapped by a master key with its own fresh nonce. Both layers bind the shop id and the integration account id as authenticated data, and the wrap also binds the key id and version. A row copied to another account, or a key label edited in the database, fails to decrypt. All failures give one generic message.
3. Master keys live only in the deployment environment: `SECRETS_KEYS` (list of `id:version:base64 of 32 bytes`) and `SECRETS_ACTIVE_KEY` (`id:version`). Required in production; the API refuses to start with a malformed ring and logs only key labels. The database never holds a master key. Make a key with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`.
4. BACKUP OF THE MASTER KEY (owner decision needed before the first real customer): the database backup alone cannot be decrypted without the master key, and the master key exists only in Railway settings. Keep a second copy of every key version in a password manager or another offline place that is NOT the same account. If every copy is lost, every stored integration secret is lost (merchants must reconnect). If a copy leaks, rotate.
5. Rotation procedure (two steps, no downtime):
   1. Generate a new key, add it to `SECRETS_KEYS` as the next version, set `SECRETS_ACTIVE_KEY` to it, keep the old key in the list, redeploy. New secrets use the new key at once; old ones still open.
   2. Run `rewrapStaleCredentials` until it reports no failures and `moreMayRemain` is false. It unwraps each data key with the old master key and wraps it with the new one; the secret ciphertext does not change. Only then remove the old key from `SECRETS_KEYS`.
   Removing the old key before step 2 finishes makes those credentials unreadable (reported as `unknown_key`). If any result has failures, stop and fix those rows first; the function does not retry them.
   A compromised master key needs more than a re-wrap if the database was also copied: re-wrapping protects stored rows going forward, but a copy of the old database plus the old key still opens. In that case also replace the provider tokens themselves (revoke and reconnect).
6. Scheduling: the rotation function is not scheduled yet (the job queue is phase 18). Until then it is a function only, run by hand by a maintenance script written when first needed.
7. Revoking a credential wipes the encrypted secret at once (not just a flag). Reading a credential is not audited (it happens on every message); setting, revoking and re-wrapping are audited in the same transaction.
8. Agents: the credential service accepts only user and system actors by type. There is no agent tool for credentials (docs/05 section 4).
9. Audit redaction (`backend/src/audit/redact.ts`) removes values of sensitive key names and token-shaped strings and caps size. It is a safety net, not a replacement for passing only the few changed fields. Docs/03 section 5 item 4 asks for allow-listing; the audit writer is deny-list based plus a size cap, and the log redaction (`LOG_REDACT_PATHS` in `backend/src/logger.ts`) is also a deny-list of paths. Both are known gaps against the allow-list goal (open item).
10. Sentry `beforeSend` redaction is not done: Sentry is not installed yet (phase 53).
11. Logging: `SECRETS_KEYS`, `SECRETS_ACTIVE_KEY` and `DATABASE_URL` are in the log redaction paths. The key ring is logged as labels only.
12. Audit is append-only for the application and for the table owner. Retention deletion (24 months) needs a reviewed maintenance path and is not built.

## 19. Phase 7 notes: rate limiting, abuse protection, security headers (written, not run)

1. Section 7 item 4 named express-rate-limit. Phase 7 uses a small own limiter (`backend/src/ratelimit`) instead. Reasons: the library's exact API could not be checked without internet; the same code must also serve non-HTTP callers (jobs, AI gateway per agent and scope, adapters); and it could be tested here. The store sits behind an interface (`RateLimitStore`), so a shared store (Redis) can replace the memory store without touching callers. Swapping to the library later is possible and is the owner's call.
2. Counters live in the memory of each API instance. With several instances an attacker can get up to the limit on each. Accepted for the start; add a shared store when more than one API instance runs or measurements show abuse.
3. `TRUST_PROXY_HOPS` must equal the number of reverse proxies in front of the API (Railway: probably 1, VERIFY). Too low: every client looks like the proxy and they all share one per-IP counter. Too high: a client can forge its address with `X-Forwarded-For` and dodge the per-IP limit. The server warns at startup when it is 0 in production. IPv6 clients count per /64.
4. Many phones in Pakistan share one carrier address (carrier-grade NAT). The per-IP limits are therefore high and only protect the server; fairness comes from per-user and per-shop limits.
5. The token failure limit also blocks valid users behind the same IP while an attacker is active (100 failures in 15 minutes). Accepted; tune from measurements.
6. Store failure policy: default fail open (the request passes and a warning is logged); `authFailures` and `createShop` fail closed. Since phase 269 an `authFailures` block applies only to requests without a valid token.
7. Login, sign-up and password reset brute force: Supabase enforces its own limits (Authentication > Rate Limits in the dashboard; owner should check them). CAPTCHA (Supabase supports it) is a later option. The API never sees passwords.
8. Slow connection abuse: `headersTimeout` 15 s, `requestTimeout` 30 s, `keepAliveTimeout` 65 s (verify against the proxy's idle time).
9. Web headers (`frontend/next.config.mjs`): nosniff, frame denied, referrer policy, permissions policy, HSTS. NO Content-Security-Policy yet: Next.js needs a policy with per-request nonces, which cannot be written or tested without running the app (open item). Not run.
10. Not done (not in scope of phase 7): per-customer message limits (needs conversations, phase 19), per-provider limits (adapters), AI budget limits (phase 33), webhook limits (phase 17), CAPTCHA, IP block lists, a limit on database connections per tenant.

## 20. Phase 8 notes: tenant isolation suite (written, not run)

1. Section 14 item "isolation tests run in every phase" now has a home. The suite has four parts, all driven by ONE registry (`backend/src/isolation/registry.ts`) that classifies every table, route, storage bucket, job type and admin surface:
   1. Text guards in CI (`isolation.guard.test.ts`, no database needed): a table in a migration, or a route in `backend/src/routes`, that is not in the registry FAILS the build. A shop route must use `requireShop` with its permission, and the shop limit must come after it. Nothing may be mounted under `/admin`. Only registered tables may be granted to `authenticated`, never to `anon`. Storage use fails until a bucket is registered. The SQL suite's registry block must equal the TypeScript one.
   2. Database suite (`supabase/tests/isolation_suite.sql`, by hand on a local Supabase): every table in `public` and `private` is classified and has row level security; anon has nothing; authenticated can only read where registered; backend roles never get TRUNCATE; with shop A in the transaction neither `app_api` nor `app_worker` sees a row of shop B or a platform-scope row; without a shop nothing is visible (fail closed); cross-shop inserts are refused and cross-shop updates change zero rows; custom roles of another shop are invisible. A conditional part checks the future role `app_platform_ai` (no privilege on any table, no RLS bypass) and starts working the moment phase 8A creates it. `supabase/tests/run-all.sh` runs all SQL files in order.
   3. API matrix (`isolation.http.test.ts`, supertest): for every registered shop route: no token 401; stranger, unknown shop and malformed id give the identical 404 body; a refusal never leaks another shop's names; a member without the permission gets 403; a member of two shops reads each separately and the store only ever receives the shop of the verified membership; header, query or body shop ids are ignored. User routes list only the caller's data; public routes carry no shop or person data.
   4. Transaction runner tests (`db/pool.test.ts`): tenant settings are sent as transaction-local parameters, never in SQL text; an empty shop for user transactions; empty user for jobs; rollback and connection destruction on failure.
2. Files, jobs and admin: no storage bucket, job type or admin surface exists yet. The guards fail the day the first one appears, which forces the phase that adds it (13 files, 18 jobs, 51 and 52 admin) to register it and add its cases here: bucket paths start with `shop_id/` and need a policy test; job payloads carry `shop_id` and run through `inJobTx`; admin access needs a support session.
3. Agent and platform scope (docs/05): platform audit rows are tested now (never visible to shop-scoped roles). Cases for agent tables, tool calls and the Company AI role are conditional and activate in phase 8A; docs/05 sections 19 and 21 list the agent cases 8A must add (forged scope, forged agent id, memory isolation, the Company AI role denied on every table).
4. Limits of this suite: it checks what the registry lists. It cannot find a leak inside a handler that queries correctly-scoped tables but returns the wrong thing (that is what code review and the per-feature tests are for), and the SQL part is not part of CI because CI has no PostgreSQL with Supabase's `auth` schema (open item).

## 21. Phase 8A notes: AI governance in the database (written, not run)

1. Agents cannot change their own authority: grants, budgets, kill switches, autonomy level and admin users accept changes only from transactions that declare a human actor (`app.actor_type = 'user'`). A missing declaration is refused. See docs/01 section 20 item 8 for the two narrow background-job exceptions and the honest limit of this protection.
2. The Company AI role (`app_platform_ai`) has no privilege on any table of `public` or `private` and no usage on `private`. The isolation suite enumerates every table and fails if that ever changes.
3. Platform permissions are code, not data: a shop owner can never grant them because they are not in the permission table.
4. Emergency switch: `AI_DISABLED_SCOPES` (set on the host, applied on restart). The database kill switches are checked fail closed.
5. Everything here is unverified until the migration runs on a database and the SQL checks pass.

## 22. Phase 9 notes: privacy framework (written, not run)

1. What exists: retention settings, consent history, export and deletion requests with an enforced life cycle, a handler registry that every holder of customer data must join, a retention engine with floor of 30 days, the personal data map with CI guards, routes and a web screen. What does not exist: customers, messages, media, orders and AI tables, so no real erasure or expiry runs yet. Nothing here has run against a database.
2. Rule for later phases: a new table is classified twice (isolation registry, personal data map). A table holding customer data needs a registered handler (export and erase) and, if it expires, a registered retention target. Order of registration: files before rows.
3. Erasure is one transaction: every holder's erase step and the request record commit together or not at all. Failure details never reach the client or the audit log (only a code).
4. Exports are not stored anywhere (no file storage yet) and are capped at 5 MB. Larger exports need file storage and a time-limited link (phase 13 and later).
5. Kept on purpose (assumption, legal review): consent history and request history stay after a customer deletion. They hold an opaque id, no name or contact; once the customer row is anonymized the id means nothing.
6. AI: the data map lists AI memory, notes, agent runs, tool calls, proposals and recommendations as planned customer-data holders with their retention rule (memory follows the merchant's `ai_memory_days`). Phase 33B and later cannot create those tables without a handler.
7. The retention sweep has no scheduler yet (job queue, phase 18) and no targets. It reads the list of shops through `private.list_shop_ids` (worker only, ids only).
8. Still open: shop closure and account closure flows, per-country retention periods after legal review, deletion of audit rows after 24 months, deletion of data held by sub-processors (Supabase backups, Resend, AI providers): backups age out by the provider's retention, and the privacy notice must say so.

## 23. Phase 10 notes: onboarding (written, not run)

1. The wizard cannot be used to make a shop active without a person: every write needs a person actor, `private.complete_onboarding` re-checks membership and `settings.write` itself, and the shop must be in `onboarding`.
2. "Never pre-ticked or skipped" (brief 3.8) is enforced on the server, not only in the screens: unanswered explicit steps block completion, the defaults for them are never saved on the merchant's behalf, and the terms answer must be `true` for both texts.
3. The acceptance is recorded as consent with the draft version labels in `LEGAL_TEXT_VERSIONS`. The real terms and privacy texts do not exist yet (brief 3.1: templates before the first paying customer); the labels must change when they do, and the screens must then link to them.
4. Choices only: the wizard stores no names, numbers, tokens or account details. Connecting accounts and entering payment details are later phases with their own secret handling (docs/03 sections 5 and 18).
5. Idempotency keys are not secrets and are scoped to the person; a stolen key lets nobody else read the shop.

## 24. Phase 11 notes: settings (written, not run)

1. Name, time zone and default language change only through `private.update_shop_basics`, which re-checks the shop, the membership and `settings.write` itself; every settings write needs a person actor. The business country cannot be changed by any route, and the currency is locked once the shop is active (money safety: a currency change after orders exist would corrupt amounts).
2. A staff member without `settings.write` can read settings (members see how their shop is configured) but never change them; a stranger cannot tell whether the shop exists (404).
3. Settings changes are audited with before and after of only the sections sent. No secrets or personal data are part of settings.

## 25. Phase 13 notes: catalog and courier registry (written, not run)

1. Catalog data is shop scoped with row level security; a variant can never reference a product of another shop (composite foreign key); products and variants are never deleted, only archived, so later orders keep their references. Changes need a person actor and are audited with before and after.
2. Attribute values are merchant text stored as jsonb: bounded in size (database check and service), only keys defined for the category, no HTML is interpreted anywhere (screens render text). Reference tables carry no personal data and have no write grant for any backend role.
3. Courier adapters (future): no network call inside a database transaction; credentials only from the encrypted credential store; webhook signatures verified on the raw body; events carry a stable id and are idempotent; a late event never moves a shipment backwards (status machine in code, tested). Nothing is integrated and no provider is enabled; the database refuses an available courier without a code adapter.

## 26. Phase 40A notes: logistics (written, not run)

1. Credentials stay in the encrypted store; `shop_courier_settings` links to the connection and holds only non-secret config. No provider call happens inside a database transaction.
2. Money rules live in the backend and the database: policy limits, approval threshold, daily spend (fees of quotes already used today, UTC day) are applied per candidate before a provider is chosen. Settings, rates and policy are changed by a person only (database trigger); the AI exception agent cannot change them or raise a limit.
3. A quote is single use and expires; selection records are append only and carry the policy snapshot, so every choice can be explained and audited.
4. Duplicate bookings are prevented by design: our reference is the idempotency key, an uncertain outcome is settled by lookup first, and the booking table (later) allows one live booking per job.
5. Webhooks (phase 40): verify the signature on the raw body, give each event a stable id, accept late and duplicate events, never move a shipment backwards. Provider text and webhook payloads are untrusted data for the AI.

## 27. Phase 14 notes: bulk import (written, not run)

1. The file is read in the browser; the server only receives JSON rows. No file is uploaded or stored, so there is no server-side parser (spreadsheet formats, zip, XML) to attack. A client side size limit (5 MB, 5000 rows) is a convenience; the server limits are 500 rows per batch, 500 characters per cell, 60 columns, 1 MB per request on this route only.
2. Cell text is untrusted merchant data. It is checked against the category definitions, stored as typed text or numbers, and never executed or interpreted as a formula (nothing is exported). Problem messages and the stored history never repeat cell values, so a bad file cannot put text into logs or screens through the error list.
3. Imports need catalog.write and a person actor; they are rate limited more tightly than normal catalog calls; every batch is one transaction with one audit entry.
4. Duplicate protection is by batch key and by SKU; there is no protection against a merchant importing the same file with a new import id and no SKUs (they get duplicates by name). The result screen shows what was created.

## 28. Phase 15 notes: inventory (written, not run)
1. Isolation: all three tables are registered as tenant tables (registry and SQL suite), three routes are registered, the HTTP matrix covers the two GET routes with the same variant id in two shops. The SQL test `inventory.sql` tries cross-shop writes (policy and foreign key), the client and anonymous roles, and the job role.
2. The ledger is append only (no update or delete grant) and stock changes by a person are audited (`inventory.adjust`, before and after on_hand, no free text). A failed audit write rolls the change back.
3. No customer data is stored. The movement `actor_id` and the merchant's `note` are listed in the personal data map under subject member.
4. A guard test fails if a level is updated without its own rule in the statement, if a file outside the inventory module writes the stock tables, if a route can reserve or release stock, or if the stock operations open their own transaction.
5. Overselling is prevented in three layers: the conditional UPDATE, the CHECK constraints, and the nightly drift check. Concurrency is only proven by `stock.concurrency.test.ts` against a real database (brief item 130).

## 29. Phase 16 notes: public catalog link page (written, not run)

1. This is the first route that shows one shop's data to a person who is not a member. The registry has a new scope `public_shop` with its own guard tests: no `requireShop`, no shop id in the URL, body or query, the per-IP limit, an allow list answer, one identical 404, and the mount placed before the signed-in router.
2. Opt-in: the page is off by default; enabling needs `catalog.write`, a human actor and an active shop; every change is audited. The merchant screen asks for a tick that all offered products and prices become visible to anyone with the link. There is no per-product hide yet (brief item 134).
3. Existence is not leaked: unknown, off, suspended, unfinished and malformed slugs are indistinguishable. Slugs are readable (derived from the shop name), so anyone can GUESS a slug; they only get an answer for shops that chose to publish.
4. Stock is shown only as in stock or out of stock, never as a number. Prices and descriptions are public by the merchant's choice.
5. Abuse: per-IP limit 120 per minute (people behind one carrier address share it; see item 135), the global per-IP limit, a 48 item page cap, an offset cap of 10000, no free text search (an unindexed `ilike` on an open route is a cheap denial of service), only indexed reads.
6. The page fetches from the browser, so the limit sees the real visitor address. A server-side fetch would make every visitor look like the web server. Trade-off: no search engine or WhatsApp preview with the shop name (brief item 136).
7. Web security headers (no embedding, no referrer policy changes) apply as before; the page sets no cookie of its own.

## 30. Phase 17 notes: webhook ingestion (written, not run)

1. New route scope `provider` in the isolation registry. Guard tests: raw body parser and no JSON parser, no sign-in or shop id anywhere in the route, the failure budget before the backstop before the body read, 200 only after the store, mounted before the global per-IP limit and before every JSON parser, not under `/v1`, no route reaches the claim side of the inbox.
2. Forged and replayed webhooks (docs/03 section 2 item 5): signature on raw bytes in constant time; replay window tied to a signed timestamp; idempotency by `(provider, dedupe key)`; a replay of an old valid request is refused, a fresh retry by the provider is a duplicate. A provider that signs no timestamp has idempotency only (documented per adapter).
3. Existence is not leaked: every refusal is the same 401 and an unknown provider is the same 404 as any missing path. For account-scoped providers the account lookup happens before the signature check, which is the only way to pick the secret; it is not distinguishable from a bad signature.
4. Cross-tenant safety: the shop is never taken from the URL, a header or the body alone. It comes from the provider account id AFTER verification, through a function that returns a shop only for exactly one connected account; two shops claiming one provider account id means nobody receives the event. The database refuses an event whose account does not belong to its shop and provider.
5. Fail closed on secrets: missing or short secret means every event of that provider is refused. Placeholders shorter than 16 characters are ignored.
6. Sender behind many addresses: the failure budget counts per address. Behind a proxy the address is correct only when `TRUST_PROXY_HOPS` matches the real number of proxies (section 19). A provider's real traffic is never counted against the budget.
7. Personal data: payloads may hold personal data. 90 day blanking, blanking on a deletion request for linked events, no raw body stored. Logs carry provider key and reason only.
8. Not done here: the per-provider intake pause (a kill switch that stores but does not process; belongs with the worker), the admin review list of unresolved events (admin phases), alerts on the webhook error rate (phase 53).

## 31. Phase 18 notes: worker and queue operations (written, not run)

1. **Worker service.** Second Railway service from the same repository, start command `pnpm --filter @chatdukan/backend start:worker`. Variables: `WORKER_DATABASE_URL` (role `app_worker`, DIRECT Supabase connection on port 5432, not the transaction pooler: pg-boss needs a session connection), `SECRETS_KEYS` and `SECRETS_ACTIVE_KEY` (for key re-wrapping), `AI_DISABLED_SCOPES`, `LOG_LEVEL`. The shared config still demands `DATABASE_URL` in production, so give the worker service that variable too (it is not used by the worker) until the config is split. Give `app_worker` a login and a long random password (comment in migration 0).
2. **First start.** pg-boss creates its tables in schema `pgboss` as `app_worker`. If the first start fails with a permission error, the role or the schema grant of migration 16 is missing. Check that `pgboss` is not exposed by the Supabase data API.
3. **What a compromised worker can do** (it holds `app_worker`): it can read rows of the shop it is working on, claim and finish outbox rows, and use the narrow cross-shop functions (shop ids, counts, dead letter list). It cannot read another shop's tenant tables, cannot touch `private.admin_users` or the AI platform tables, and cannot write the outbox for a shop other than its transaction's.
4. **Alerts to wire in phase 53.** Any `dead letters are waiting` error line, `queue_stats` oldest waiting age above 300 seconds for customer replies, `stock drift found`, `scheduled job failed`, `could not send the job`. Until then the log is the only signal.
5. **Capacity assumptions** (to measure in phase 55): one worker process, 3 rows per shop in flight, 200 waiting jobs before backpressure, dispatcher wakes every 2 seconds when idle (setting `WORKER_DISPATCH_INTERVAL_MS`), 20 rows per round. The claim serializes on one advisory lock and scans at most 500 shops with due rows per call; revisit if there are many thousands of busy shops.
6. **Runbook seeds (phase 56).** Stuck queue: read the `queue_stats` log line, then `private.queue_stats()`. A row that stays `processing` after its lease is leased again by itself. Dead letters: list, fix the cause, replay (audited). pg-boss tables can be inspected in schema `pgboss` with the owner role.

## 32. Phase 19A notes: customers and conversations (written, not run)

1. **Customer text is untrusted.** Message text, profile names and file names come from outside. They are stored as written (parameters only, never built into SQL), NUL and other control characters are removed (PostgreSQL cannot store NUL), and every screen must render them as plain text. Never as HTML, never as a prompt instruction without the AI layer's own rules (docs/05).
2. **No personal data in logs or audit.** Customer and conversation changes write audit rows with ids, field names, status and AI mode only: never a name, number, e-mail, address or message text. A guard test reads the services and fails if a value is added. The rate limiter key for a customer is a hash, not the phone number.
3. **Isolation.** Every link is a composite (shop_id, id) key, every statement names the shop, RLS is on, nothing is granted to the browser roles. The HTTP matrix covers the two read routes of each router with the same customer and conversation id in two shops.
4. **Erasure.** A deletion request runs, in one transaction: media (transcripts blanked, rows marked, files NOT deleted: brief item 154), conversations and messages (deleted), addresses and identities (deleted), customer (anonymized, frozen). Consent proof and the request record stay. A provider event is blanked only if it is linked to the customer (brief item 142 stays open until an adapter links events).
5. **Retention.** Chat messages and media follow `retention_chat_days` and `retention_media_days` (never below 30 days) through the nightly task; deletions are in batches of 5000, at most 20 batches per shop per night.
6. **Floods.** One person cannot start AI work by sending many messages (soft limit) and cannot fill the database (hard limit). The limits are in memory per process (brief item 159).
7. **Replies are not sent here.** A member reply is stored `queued`. Nothing in this phase calls an outside service. The 24 hour rule and template messages belong to phase 22.
8. **Owner actions before real customers:** apply migrations 15 to 17 and the SQL suite (item 168), confirm PostgreSQL 15 or newer (item 156), decide the storage deletion job (item 154), decide customer permissions (item 157).
