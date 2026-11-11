# CHANGES-phase-13.md

Phase 13: products and variants (B W M), with two scaling rules from the owner: categories are data, and couriers plug in later without schema change. Written, not built or run.

## What was added
1. Migration 10 `supabase/migrations/20261106120000_catalog.sql`: reference tables `catalog_units`, `catalog_categories`, `catalog_attribute_defs`, `couriers`; tenant tables `products`, `product_variants`. Seeds: 8 units, 4 categories, 12 attribute definitions, 2 couriers (planned, no adapter).
2. Rule A (categories are data): category specific values live in jsonb (`attributes` on products and variants), checked at runtime by `validateAttributes` against rows in `catalog_attribute_defs`. Weight and volume use fractional quantities (`quantity_step`, `min_quantity`, unit `kg`), phones use `tracking = serial`. A test adds a new category ("sofas", with an inherited attribute) as data only and creates a product in it.
3. Rule B (couriers): `couriers` registry table (the database refuses `available` without an adapter), adapter contract, capability flags and shipment status machine in `backend/src/couriers`. No provider is integrated or named.
4. Backend: `modules/catalog` (repo, service, registry service), routes `/v1/shops/:shopId/products` (6) and `/v1/catalog` (3), rate policy `catalog`, isolation registry, data map, audit entries.
5. Shared: schemas, endpoints, hooks, attribute validator, form helpers, English and Urdu strings and error messages. Navigation entry `products` is now available.
6. Web: `/dashboard/products` with list, create, detail, variants. Mobile: product screen and shell case. Fields are drawn from the category definitions.
7. Docs: docs/01 section 24, docs/02 section 30, docs/03 section 25. Brief: phase 13 row, assumption 26, open items 101 to 108, phase log. Phase 12 report moved to docs/history.

## What was run (stand-in runner on Node test runner and tsx, NOT part of the project)
60 new checks, all passing: attribute validator 9, form helpers 7, catalog service with fakes 25, SQL and registry guards 11, courier contract and status machine 8. Existing checks still passing: isolation guard 13, data map guard 9, seed sync 24, settings service 13, privacy service 19, rate limit policy 6, translation parity 3, navigation guard 10, RTL guard 41. One change was proven to be caught: switching off the fraction rule made 2 service checks fail.

## What was NOT run
1. Migration 10 and `supabase/tests/catalog.sql`: no database. Expect small fixes on the first run.
2. `backend/src/routes/products.test.ts` and the extended HTTP isolation matrix: supertest and jose are not installed here.
3. The TypeScript compiler on the real projects: packages missing. Every changed file was only syntax-checked.
4. The web and mobile screens: never rendered. No browser, no phone.
5. The real `vitest`: the checks above ran on a stand-in. `registry.test.ts` could not run on it (`it.each`), unrelated to this phase.

## Decisions for the owner
See brief assumption 26 and open items 101 to 108. The main ones: courier providers are not seeded until terms are verified; merchants cannot create categories yet; serial numbers (IMEI) arrive with inventory in phase 15.

Next numbered phase: 14, not started.
