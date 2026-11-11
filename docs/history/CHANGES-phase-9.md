# CHANGES: Phase 9, privacy framework (B W)

Status: WRITTEN, not built, not typechecked with the real toolchain, not run against a database, web screen never rendered. Same state as phases 2 to 8A (no internet in the sandbox).

Dependency check: phase 9 needs shops and roles (4B), audit (6), limits (7), the isolation registry (8) and the human-only guard (8A). All are in the ZIP. It does NOT have customers, messages, media or AI memory yet (phase 19 and later), so this phase builds the frame they must join, not the erasure of real data.

## 1. What was built
Database (migration `20261103120000_privacy.sql`):
- `shop_privacy_settings`: retention choices (chat 90, 180, 365, 730; media 30, 90, 180, 365; AI memory 90, 180, 365, 730), defaults when no row, human only.
- `consent_records`: append-only consent history (customer or member, purpose, granted, channel, text version, source), row policy ties the recorder to the person.
- `data_requests`: export and customer deletion with an enforced life cycle, one open request per customer and kind, counts only, never personal content, never an AI actor.
- `private.list_shop_ids` (worker only, ids only) for the retention sweep.
Backend (`modules/privacy`):
- Personal data map: every current table classified, plus planned customer-data tables including AI memory, notes, agent runs, tool calls, proposals, recommendations. CI fails when a table is added without an entry.
- Handler registry (export and erase per holder), consent export handler, privacy service (all or nothing, audited, generic failures), retention engine (floor 30 days, error isolation, sweep over shops), pg repo.
- 8 routes under `/v1/shops/:shopId/privacy` (settings get and put, consents get and post, requests list and get, export, delete-customer), strict bodies, `confirm: true` for deletion, 5 MB export cap, own limits `privacy` and `privacy_request`.
Shared and web: privacy schemas, `put` in the API client, endpoints and hooks, English and Urdu strings, web `PrivacyPanel` (retention choices and request history) for people with `privacy.manage`.
Tests and docs: `supabase/tests/privacy.sql`, isolation registry and suite extended (3 tables, 8 routes, mount), docs/01 section 21, docs/02 section 26, docs/03 section 22, docs/05 section 24, READMEs, brief (row 9, assumption 22, items 75 to 81, log). Phase 8A report moved to `docs/history/`.
Mobile: none. Written reason: merchant administration task, the brief table lists this phase as B W; mobile gets it with Settings (phase 11).
No new dependency.

## 2. Tests and checks actually run
Stand-in runner (vitest shim on Node's test runner plus `tsx`, zod 3.23 instead of 4; not in the ZIP):
1. New and passed (57): privacy service 19, retention 9, data map guard 9, handler registry 7, repo mapping 5, consent handler 1, schemas 6, API client `put` 1.
2. Re-run and passed: every earlier runnable test (AI 57, isolation guards 13, rate limit 21, secrets 51, audit 16, pool 8, migration guardrails 16, translation parity 3, auth 14).
3. Mutation check: adding a table to the isolation registry without a data map entry made two guards fail, as it should.
4. Stub typecheck, strict (packages replaced by `any`), over all backend files: no error besides stub noise. NOT a real typecheck. Shared hooks, shared client changes and the web component were NOT typechecked.

## 3. NOT run or verified
- `privacy.sql` and the extended `isolation_suite.sql` on a database; migration 7 never ran (SQLSTATE codes, trigger order and the upserts are from memory).
- `routes/privacy.test.ts`, `isolation.http.test.ts` and every test needing supertest or jose; the registry and access tests on real zod 4.
- The web panel, hooks, translations in a browser; Next.js build; real typecheck, lint, CI.
- No real data is erased or expired: nothing holds customer data yet, the retention engine has no targets and no scheduler.
- Not built: shop closure and account closure flows, export storage for large exports, per-country retention after legal review, 24-month audit expiry, backup and sub-processor deletion notices.

## 4. Problems still open
1. Old blockers unchanged: no Supabase project, migrations 1 to 7 never applied, CI never reported, web and mobile never opened.
2. Owner action: run migration 7 and `supabase/tests/run-all.sh` on a local Supabase.
3. Export and deletion answer 404 `customer_not_found` for every id until phase 19 (by design, fails closed).
4. Confirm the defaults in brief assumption 22 (retention choices, history kept after deletion, 5 MB export cap, 30 day floor). Retention periods and the legal basis need legal review per country.
5. Urdu strings need a native review.
6. Still open from earlier phases: master key backup decision (item 49), `TRUST_PROXY_HOPS` in production (item 58), SQL suites not in CI (item 65).

Phase 9 complete. Write next for phase 10.
