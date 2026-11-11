# CHANGES-phase-16.md

Phase 16: public catalog link page (B W). Written, not built or run. Under the owner's testing policy NOTHING was executed: no tests, no migration, no build, no deployment. Everything below was checked only by reading.

## What was added
1. Migration 14 `supabase/migrations/20261110120000_public_catalog.sql`, no new table. The switch is the existing column `shops.catalog_enabled` (off by default). `private.set_catalog_enabled` (member with `catalog.write`, human actor, active shop to turn on) and `private.public_catalog_shop` (slug in, at most one active published shop out, four columns, `app_api` only).
2. Backend `modules/public-catalog` (repo, service, index), routes `public-catalog.ts` (`GET /v1/public/catalog/:slug`, no sign-in, mounted before the signed-in router) and `catalog-page.ts` (`GET` and `PUT /v1/shops/:shopId/catalog-page`, audited). Rate policy `public_catalog` per IP. New registry scope `public_shop`.
3. Shared: `schemas/public-catalog.ts` (allow list answer), endpoints, hooks, menu entry `catalog` (web only), English and Urdu strings.
4. Web: `/c/<slug>` (shop language, switchable, category filter, paging, in stock or not, noindex layout) and `/dashboard/catalog` (switch with a tick, link, copy).
5. Tests written: `public-catalog/service.test.ts`, `public-catalog.guard.test.ts`, `routes/public-catalog.test.ts`, `routes/catalog-page.test.ts`, `shared/.../public-catalog.test.ts`, `supabase/tests/public_catalog.sql`, new `public_shop` cases in the HTTP matrix, nav test updated.
6. Docs: docs/01 section 28, docs/02 section 34, docs/03 section 29, docs/06, supabase README, the brief (row 16, assumption 29, items 133 to 139, log). The phase 15 report moved to docs/history.

## Exceptions (written reason)
Mobile has no screen for the switch (agreed exception: public catalog page is a web link; item 136).
