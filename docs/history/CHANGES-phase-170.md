# Phase 170 (old 40 part 1): courier booking tables (MIGRATION 65). NOT RUN (python checks of the SQL text only).
New: supabase/migrations/20261228120000_courier_booking.sql; supabase/tests/courier_booking.sql; backend/src/modules/courier-booking-migration.guard.test.ts; docs/15-courier-booking.md
Changed: supabase/tests/{run-all.sh,isolation_suite.sql}, backend/src/isolation/registry.ts, backend/src/modules/privacy/data-map.ts, PROJECT-BRIEF.md, this file.
First real run: the SQL test may need small fixes (docs/15 open item 1).

Fix 1 (after CI run #155): removed duplicate keys telegram and shop_not_active and added nav.telegram in shared/src/i18n/resources/{en,ur}.ts; added "telegram" to NAV_KEYS in shared/src/navigation/nav.ts. Full test run not done.
Fix 2 (after CI run #156): mobile ai-limits-panel data check; 41 lint errors addressed. Lint, typecheck and tests not run here.
Fix 3 (after CI run #157): backend typecheck errors and 2 lint errors; delivery routes moved into ROUTES in isolation/registry.ts. Not run here.
Fix 4 (after CI run #158, 94 backend test failures).
Code: rules.ts handles zod's ["string","null"]; pgOrderPaid moved to orders/repo.ts; one log message in account-deletion/erase.ts; registry ALLOWED_MOUNTS completed.
Tests: outdated expectations updated to later phases; harness fixes (job-harness shopRunning, orders fake inJobTx).
OPEN GAP: isolation.http.test.ts has no fake service for 13 route groups (NOT_WIRED): owner-reads and shop-separation checks are not run for them.
Full test run not done here.
Fix 5 (after CI run #159): database job pulls Supabase images from ghcr.io and tries `supabase start` up to 3 times (.github/workflows/ci.yml). Not yet run.
Fix 6 (after CI run #160): database job prints a short error (also as an annotation) for supabase start and SQL checks. The cause is not yet known.
Fix 7 (after CI run #160): first real database error. order_items had no unique (shop_id, id), which return_items needs; added in migration 20261210120000. All other foreign keys checked by a script. Migrations not run here (no Postgres).
Fix 8 (after CI run #161, migrations now apply): grant execute on private.courier_booking_system_only; run-all.sh prints the first error of each failed file at the end. 18 other SQL check files still fail, causes not yet seen.
Fix 9 (after CI run #162, SQL checks).
Real bugs fixed: media migration had dropped the "external message id is set once" rule; courier delivery could not move requested -> assigned; ai_recommendations, ai_notes and followup_tasks never revoked Supabase default rights (anon had SELECT); feature flag change log ordering.
Test fixes: seed data missing required columns or parent rows; expected error codes; order event count; platform views check skips the extensions schema.
Not run here (no Postgres). Only the first error of each file was known, so more may follow.
Fix 10 (after CI run #163): Supabase CLI pinned to 3.7.0 in ci.yml instead of latest. Not yet run.
