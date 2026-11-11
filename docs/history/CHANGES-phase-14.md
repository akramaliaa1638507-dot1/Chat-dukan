# CHANGES-phase-14.md

Phase 14: CSV and Excel import (B W; web only, agreed exception "large file import"). Written, not built or run. Under the owner's testing policy no test, CI run, migration or deployment was executed.

## What was added
1. Migration 12 `supabase/migrations/20261108120000_catalog_import.sql`: `catalog_import_batches`, append only, person only, shop scoped; its primary key `(shop_id, import_id, batch_no)` is the idempotency key. Registered in the isolation registry, the SQL suite and the data map.
2. Route `POST /v1/shops/:shopId/products/import` in `backend/src/routes/products.ts` (catalog.write; rate policy `catalog_import`; 1 MB body for this route only in `backend/src/app.ts`). Wired in `app.ts` and `server.ts`.
3. Backend: `modules/catalog/import-plan.ts` (pure checker: groups rows into products, converts and checks every field, rejects a whole product on any problem), `modules/catalog/import-service.ts` (check or import ONE batch in one transaction, replay from the batch record, SKU and product-limit checks, one audit entry), `modules/catalog/validators.ts` (the shared "valid variant" rules moved unchanged out of `service.ts`, which now imports them), `findExistingSkus` added to the catalog repo (pg and fake).
4. Shared: `schemas/catalog-import.ts`, `catalog/import-file.ts` (CSV parser, header mapping, spreadsheet reading, grouping and chunking so a product never splits across batches, template), the endpoint `importProducts`, the hook `useImportBatch`.
5. Web: `frontend/app/import-panel.tsx`, page `/dashboard/products/import`, a link on the product list, template download, check, progress, resume after a failure, problem table. English and Urdu strings. `read-excel-file` added to `frontend/package.json`.
6. Docs: docs/01 section 26, docs/02 section 32, docs/03 section 27, docs/06 (checklist), the brief (row 14, assumption 27, open items 117 to 122, log). The phase 40A report moved to docs/history.

## Design in one paragraph
The browser reads the file, so the server never parses a spreadsheet. Rows travel as text in batches of at most 500, all rows of one product in one batch. Each batch is one transaction: products and variants are created and one record is written. Sending the same batch again returns the stored answer, so a lost answer or a double click never imports twice. A product with any problem is skipped completely and listed with row, column and a code; problem messages never repeat cell values.

## Existing functionality preserved
`service.ts` of the catalog lost only code that moved to `validators.ts` unchanged (re-exported `checkQuantityRules` keeps old imports working). `CatalogRepo` gained one method. The route registry guard test now expects 7 product routes. No existing migration was edited.

## Not built
Updating existing products by SKU; import history screen or route; mobile import; background import for very large files; images and stock in the file; Urdu column names. Phases 15 and later not started.

## Tests: written, not run
`shared/src/catalog/import-file.test.ts`, `backend/src/modules/catalog/import-plan.test.ts`, `import-service.test.ts`, `import.guard.test.ts`, import cases in `backend/src/routes/products.test.ts`, `supabase/tests/catalog_import.sql` (added to `run-all.sh`). Files parse; nothing was executed.

## Owner decisions genuinely needed
None blocking. Please confirm assumption 27 (create only, whole-product rejection, web only) and open items 117 and 118.

Next numbered phase: 15 (inventory), not started.
