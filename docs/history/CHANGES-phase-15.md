# CHANGES-phase-15.md

Phase 15: inventory, atomic reservations, concurrency tests (B W M). Written, not built or run. Under the owner's testing policy no migration, CI run or deployment was executed.

## What was added
1. Migration 13 `supabase/migrations/20261109120000_inventory.sql`: `inventory_levels`, `stock_reservations`, append-only `inventory_movements`; CHECK constraints that refuse overselling and negative stock; one live hold per order and variant; idempotency key on the ledger; whole-quantity rule for units without fractions; a `(shop_id, id)` unique key on `product_variants`. Registered in the isolation registry, the SQL suite and the data map.
2. Backend `modules/inventory`: `repo.ts` (interface and Postgres, every level change is one conditional UPDATE), `stock.ts` (`reserve`, `release`, `commit`, `expireDue`, `findDrift`; no route; they run inside the caller's transaction), `service.ts` (list, movements, adjust with idempotency, audit in the same transaction).
3. Routes `GET /v1/shops/:shopId/inventory`, `GET /inventory/:variantId/movements`, `POST /inventory/adjustments`; wired in `app.ts` and `server.ts`; the `catalog` rate policy is reused.
4. Shared: `schemas/inventory.ts`, endpoints, hooks (`useInventory`, `useMovements`, `useAdjustStock`), form helpers `inventory/form.ts`, menu entry `inventory`, English and Urdu strings.
5. Web `/dashboard/inventory` (list, search, out-of-stock filter, change form, history). Mobile stock screen and shell case.
6. Docs: docs/01 section 27, docs/02 section 33, docs/03 section 28, docs/06, supabase README, the brief (row 15, assumption 28, open items 123 to 132, log). The phase 14 report moved to docs/history.

## Fixed on the way (found by running guard tests on a stand-in runner)
1. `ALLOWED_MOUNTS` was missing `/v1/shops/:shopId/products/import` (phase 14); the isolation guard would have failed in CI.
2. `shared/src/navigation/nav.test.ts` still expected the menu of phase 12 (no Products); updated to the real menu.

## What was run (stand-in runner, NOT part of the project; packages are not installed here)
Passing: stock operations and fake 20, inventory service 19, form helpers 7, inventory guards 15, isolation guards 22 (registry, mounts, routes), navigation 12, personal data map guard 9, translation parity and RTL guards 49. TypeScript syntax of every new file was parsed; no type check against the real packages.

## What was NOT run
1. Migration 13, `supabase/tests/inventory.sql` (no database). Expect small fixes on the first run.
2. `routes/inventory.test.ts` and the extended HTTP isolation matrix (supertest and jose not installed).
3. `stock.concurrency.test.ts` (needs a database and TEST_DATABASE_URL; skipped otherwise, so CI without a database does not prove concurrency).
4. The TypeScript compiler and the real vitest on the project. The web and mobile screens were never rendered.

## Not built (on purpose, see brief items 123 to 127)
Serial and batch (IMEI) units; low-stock alerts; stock in the import file; hold times and the "reduce at dispatch or delivery" setting (the caller decides); quantity step checks in `reserve`; cleanup of old reservations.

## Owner decisions needed
1. Serial and batch units (item 123): build as phase 15A before orders, or together with orders? Needed before any phone shop sells.
2. Confirm assumption 28 (a variant nobody counted has no stock; reservations have no HTTP route).

Next numbered phase: 16 (public catalog link page), not started.
