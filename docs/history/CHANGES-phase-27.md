# Phase 27: product matching, catalog, price, stock and address validation, clarification (steps 27-1 and 27-2)

Written without a runner, CI or database. Nothing was built or run, except the pure matching tests in plain node. No AI provider is called by this phase.

## Steps

| Step | What | Status |
|------|------|--------|
| 27-1 | Matching, price and stock check, shop glossary table, questions as facts, service, migration 29, privacy map, tests | COMPLETE in code, not run |
| 27-2 | Address completeness, delivery coverage by city, payment availability, questions as facts, service, tests (no migration) | COMPLETE in code, not run |

## Step 27-1

### 1. What 27-1 built
- Migration `20261121140000_product_aliases.sql` (migration 29): table `product_aliases` (row security, human writes only, no delete, composite foreign key, unique per target) and a unique key `(shop_id, product_id, id)` on `product_variants` for it.
- `backend/src/modules/ai/matching/`: `score.ts` (fold, trigram Dice, coverage, in thousandths), `matcher.ts` (candidates and decision: matched, ambiguous, none), `quote.ts` (price and stock check in integer minor units), `resolve.ts` (items to lines and questions as facts), `repo.ts` (read only), `service.ts` (one agent transaction, at most 20 items), `fixtures.ts`, five test files.
- `isolation/registry.ts`, `supabase/tests/isolation_suite.sql`, privacy `data-map.ts`: the new table is classified.
- `supabase/tests/product_aliases.sql` and the line in `run-all.sh`.
- Docs: `docs/01` (product aliases), `docs/02` section 51, `docs/06` row, brief items 284 to 286.
- The report of phase 26 moved to `docs/history/CHANGES-phase-26.md`.

### 2. What was checked
- Syntax of every new and changed TypeScript file (transpile, no errors).
- The five pure test files (32 tests: scoring, matcher, price and stock check, resolution, service with fake transaction, guards) were transpiled and run in plain node with a small stand-in for vitest: all 32 passed.

### 3. What was NOT checked
- Migration 29 and the SQL check were not run on a database. The isolation suite, typecheck, lint, build and the real vitest run were not run.
- The join on `inventory_levels` in `repo.ts` uses column names taken from the inventory code, not from a running database.

### 4. Problems still open
- Nothing from the scope of 27-1 is missing.
- 27-2 needs owner answers: delivery zones, required address fields per country, payment methods (brief item 286).
- Aliases have no routes or screens yet and there is no learned-alias flow.
- Half a kilo cannot be extracted yet: `extraction_v1` has whole quantities only.
- Nothing calls the matching service until the reply pipeline (28) and agent runtime (33A) exist.
- Paused by the owner: 33-2 and 33-3 (item 280).

## Step 27-2

### 1. What 27-2 built
- `backend/src/modules/ai/validation/`: `address.ts` (completeness by country rules, matches `customer_addresses`), `delivery.ts` (coverage by city from enabled couriers and their serviceability, own riders cover every city, cash on delivery availability), `check.ts` (everything into questions as facts, hand-over, `ready`), `repo.ts` (read only), `service.ts` (one agent transaction), `index.ts`, four test files.
- No migration, no table, no route. The owner did not answer the three questions of item 286; Claude chose defaults from tables that already exist (item 287).
- Docs: `docs/02` section 52, `docs/06` row, brief items 287 to 289.

### 2. What was checked
- Syntax of every new file.
- The 27 tests of 27-2 and the 32 tests of 27-1 ran in plain node with a small stand-in for vitest and all passed. One badly written guard check of my own was fixed first.

### 3. What was NOT checked
- Typecheck, lint, build, the real vitest run. No SQL statement was run: the joins in `validation/repo.ts` use column names read from the migrations.

### 4. Problems still open
- Nothing from the scope of phase 27 is missing.
- Owner to confirm the defaults of item 287, above all that own riders cover every city.
- Address fragments to fields, zones for own riders, other payment methods, aliases screens and learned aliases are later work (item 289).
- Nothing calls the matching or validation services until the reply pipeline (28) and agent runtime (33A) exist.
- Paused by the owner: 33-2 and 33-3 (item 280).
