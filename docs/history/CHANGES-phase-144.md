# Phase 144 (first approval tool): price change through an approved proposal (dormant)
Migration 58. No screen. Not in the grantable catalog; level 3 cannot be set yet. NOT run (no node_modules, no database): migration, SQL test, vitest, typecheck, lint, knip.

New: supabase/migrations/20261221120000_ai_price_change.sql; supabase/tests/ai_price_change.sql (+ run-all.sh); backend/src/modules/ai/tools/catalog-prices.ts (+ test); backend/src/modules/ai/ai-price-change.migration.guard.test.ts.
Changed: backend/src/worker.ts (registers the tool), docs/06, PROJECT-BRIEF.md.

Important: the database function reads the variant and the price from the approved proposal, so the price that changes is exactly the approved one.
Difference from the mockup: the approval card will show the variant id and price (the line the tool writes), not the product name and old price, until the approval screens look the variant up (phase 145 or later).
Next: phase 145, level 3 and the tool in the set-up and on both set-up screens.
