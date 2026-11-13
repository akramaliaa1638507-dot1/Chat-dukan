# 06. Final testing and stabilization checklist

Owner decision (revision 4, changed by revision 5 in the brief, section 3.15): the owner runs CI himself when he has time and reports errors; Claude never asks for confirmation at the end of a phase. Applying migrations to a shared database and deployment still wait for the owner's decision. This file is kept current with every phase. Nothing listed as "written" in any phase report counts as verified until its line here is ticked.

## A. Order of work (revision 5: CI does most of it, see docs/07-ci-guide.md)
1. Run the `Lockfile` workflow and merge its pull request (docs/07).
2. Run `CI`. It installs, lints, typechecks, tests `shared` and `backend`, builds, bundles the phone app, applies every migration to a local Supabase, runs every file in `supabase/tests` through `supabase/tests/run-all.sh`, and runs `stock.concurrency.test.ts` (it must not be skipped: the job sets `REQUIRE_TEST_DATABASE=1`). Expect a first round of fix patches (versions were written without internet; the Supabase CLI config was written without the CLI).
3. Fix every red job, one file at a time (brief rule 7), until `ci-ok` is green.
4. By hand, not in CI: open every screen in English and Urdu (RTL) on a real phone and in a browser (the list per phase is in section C).
5. Later steps from docs/07 (component tests, end-to-end, real-database repository tests, agent tests), then load, security and backup tests (phases 55 to 57), then the launch checklist.

## B. Known risks to look at first (written without a database or compiler)
1. Migration 10 and 11: trigger syntax `before insert or update of ...`, `set search_path = ''` functions that read tables with full names, jsonb size checks with `pg_column_size`, unique index with `coalesce(city, '')`, seed inserts. SQL tests expect specific SQLSTATE codes (42501, 23514, 23505, 23503, CD020); some may differ on the first run.
2. `select ... for update` on `products` needs UPDATE privilege for `app_api` (column grants should be enough). Check.
3. `numeric` and `bigint` values arrive from `pg` as text; repos convert with `Number`. Check every money column.
4. Zod 4 behaviour of `z.record`, `z.coerce`, strict objects, and `.refine` after `.strict()`.
5. Express 5 route params and the order of `requireShop`, rate limit and handlers in `routes/products.ts` and `routes/catalog.ts`.
6. Web and mobile product screens were never rendered. Tailwind and NativeWind class names, keyboard types, long lists.
7. Urdu strings written by Claude (attribute names, product screen text) need a native reader.
8. HTTP isolation matrix: it substitutes `:productId` and `:categoryKey`; confirm every GET shop route still gives exactly one shop context per call.
10. Import: the second `express.json` (1 MB) before the global one really lets a 300 KB import body through while other routes still refuse more than 100 KB; `read-excel-file` (`^5.8.5`, never installed) works in the browser build, its dynamic import and types under Next 16; a real Excel file with dates, numbers and empty cells; a CSV saved by Excel (semicolon, BOM, CRLF); 500 rows and 20 variants per product under the real database (time and lock behaviour of one batch transaction).
9. Logistics: `delivery_quotes` partial unique index behaviour under concurrent comparisons (two requests at once); the supersede then insert sequence needs a retry on 23505.
11. Inventory: the conditional UPDATE statements with `numeric` parameters (pg sends numbers as text: check the casts), the generated column `available` used in a WHERE, `for update skip locked` with `order by` and `limit`, the trigger `check_whole_stock` reading `product_variants` and `catalog_units` as the API role, and the `numeric` columns arriving as text in `repo.ts`.
12. Phase 19A: the trigger `messages_after_insert` updates `conversations` as the calling role (column grants include the columns it sets); `messages_guard` and `customers_guard` use `new is distinct from old` on rows; the lateral join for the inbox preview; `for update` on a conversation by `app_api` (needs the update grant, given on named columns); the regular expressions of `chat.guard.test.ts`.

## C. Phase by phase: written, awaiting verification
| Phase | What must be verified |
|---|---|
| 13 | migration 10, `supabase/tests/catalog.sql`, `routes/products.test.ts`, catalog service and guard tests on the real runner, product screens (web, mobile) |
| 14 | migration 12, `supabase/tests/catalog_import.sql`, `import-plan.test.ts`, `import-service.test.ts`, `import.guard.test.ts`, `shared/src/catalog/import-file.test.ts`, the import cases in `routes/products.test.ts`, the web import screen with a real CSV and a real .xlsx file |
| 15 | migration 13, `supabase/tests/inventory.sql`, `modules/inventory/*.test.ts` on the real runner, `routes/inventory.test.ts`, the extended HTTP matrix, `stock.concurrency.test.ts` with TEST_DATABASE_URL set (must not be skipped), stock screens (web, mobile) |
| 16 | migration 14, `supabase/tests/public_catalog.sql`, `modules/public-catalog/*.test.ts` and `routes/public-catalog.test.ts`, `routes/catalog-page.test.ts` on the real runner, the `public_shop` cases of the extended HTTP matrix, `shared/src/schemas/public-catalog.test.ts`, the web page `/c/<slug>` and `/dashboard/catalog` with a real shop (page off gives the same 404 as a wrong link; page on shows only active products; open it logged out and in a second browser; Urdu and English; phone width) |
| 17 | migration 15, `supabase/tests/webhooks.sql`, `webhooks/*.test.ts`, `routes/webhooks.test.ts`, `modules/privacy/webhook-events-handler.test.ts` on the real runner; with a real provider account later: a signed event answers 200 only after the row exists, a replay and a forgery do not, a burst of 50 events a second is stored once each, a duplicate is stored once |
| 18 | migration 16, `supabase/tests/job_queue.sql`, `jobs/*.test.ts` (outbox, dispatcher, runtime, maintenance, dead letters, guards) on the real runner; install pg-boss and check `jobs/pg-boss-queue.ts` against the installed version; start the worker against a local database and watch one outbox row and one cron tick run (needs a test handler registered locally) |
| 19A | migration 17 (`on delete set null (column)` needs PostgreSQL 15), `supabase/tests/customers.sql`, the changed `supabase/tests/privacy.sql`, `modules/customers/service.test.ts`, `modules/conversations/{service,inbound}.test.ts`, `chat.guard.test.ts` (regular expressions over source text), `modules/privacy/chat-privacy.test.ts`, `jobs/maintenance.test.ts` (retention), the extended HTTP matrix and data map guard on the real runner; type check of `test-support/fake-chat.ts`; with a real database: run `recordInbound` twice at once for a new person and check one customer, one thread, one message |
| 19B | `shared/src/inbox/{form,endpoints}.test.ts`, `inbox/screens.guard.test.ts` (regular expressions over the two web panels), `api/client.test.ts` DELETE cases, the changed `navigation/nav.test.ts`, `i18n` key parity (en and ur) with the new blocks; in a browser: thread with more than 30 messages, Urdu layout, reply double tap, hash links between the two screens |
| 19C | `shared/src/inbox/mobile-screens.guard.test.ts` (regular expressions over the two mobile panels and the shell), the changed `navigation/nav.test.ts` and `nav.guard.test.ts` (mobile cases now required for conversations and customers), `rtl.guard.test.ts` over the new mobile files; typecheck of `mobile` (React Native, NativeWind and i18n types in `ui.tsx` and the two panels; `textAlignVertical`, `accessibilityRole="radio"|"link"`); on a phone: the wrapping bottom bar with 7 places, Urdu direction, thread with more than 30 messages, reply with keyboard open, double tap on Send, links between the two screens, older forms still work with `keyboardShouldPersistTaps` |
| 20 | `supabase/tests/realtime.sql` (signals sent with ids only; none for a change a screen does not show; none to another shop; owner of the shop receives; member of another shop and member without `conversations.read` receive nothing; client cannot send; malformed topics never match) through `run-all.sh`; `shared/src/realtime/realtime.test.ts` and `realtime.guard.test.ts`; `ci.guard.test.ts` (new SQL file listed in run-all); typecheck of `frontend/lib/realtime.ts`, `mobile/src/realtime.ts` against the real supabase-js types; by hand with two browsers or a browser and a phone: a customer message appears within about a second (not 15), status change by one person shows for the other, turn the network off and on (it refreshes after reconnect), a member without conversations.read gets no live updates, Realtime dashboard setting "Allow public access" is OFF |
| 40A | migration 11, `supabase/tests/logistics.sql`, `logistics/*.test.ts` on the real runner |
| later phases | add a row when a phase is written |

## D. Facts that must be checked outside the code
1. Courier providers: terms, supported cities, price lists, API availability, webhook formats, rate limits. No provider row exists; add rows only after this check.
2. Cost estimates for AI (price table) against real provider invoices.
3. WhatsApp, payment gateway and SaaS billing provider rules (see the open items in the brief).

## E. Rules while this file is open
1. Do not tick a line unless the check really ran and passed.
2. A failure is a fix patch: name the file first, then give the full corrected file.
3. After the final run, replace "written" with the real status in the brief's phase table.
