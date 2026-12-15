# Phase 123 (old name 39A, part 3): refund recommendations of the merchant AI (migration 51)

Date: 2026-12-14. Owner wrote: "Next". Database, backend tools and privacy handler. No route, no screen.

## 1. What was built

- `supabase/migrations/20261214120000_ai_recommendations.sql`: table `ai_recommendations` (nobody writes it by hand), `private.ai_refund_candidates` and `private.ai_recommend_refund` (the only writer; the database computes the amounts; one open recommendation per payment).
- Tools `shop.refund_candidates` (read) and `refund.recommend` (draft) in `ai/tools/refund-recommendations.ts`, registered by the worker. The model gives a payment id, a reason code, a confidence word and a short advice text; never an amount.
- Privacy: handler `ai_recommendations` (export with the customer, delete on erasure), data map and isolation registry updated, SQL isolation suite row.
- Fixed on the way: the phase 118 delivery routes were not in the isolation route list and used a two-permission helper the guard rejects; now one permission per route and 13 rows registered. `ToolFailure` is exported.
- Docs: docs/02 sections 78 (corrected) and 83, docs/06 row 123, brief item 444.

## 2. What was tested

Plain stand-in (not vitest, zod 3): 12 tests (tools, handler), 15 (migration guard, isolation tables and shop route rules), earlier delivery and insight suites still pass.

## 3. What was NOT tested

Migration 51 and its SQL test never ran on a database. Real vitest, lint, knip. The data map and handler tests could not be loaded by the stand-in. No assistant run. Nothing from phases 39 to 123 ran in CI or on a database.

## 4. Problems still open

- FOUND, NOT FIXED (existed before): the isolation route list has no rows for `orders.ts`, `payments.ts`, `refunds.ts`, `returns.ts`, `admin-company-ai.ts` (about 31 routes), and `/v1/admin/company-ai` is not a registered prefix. CI will fail until they are added.
- Nobody can see a recommendation yet (no route or screen). Nobody can grant the tools to an assistant yet (no grants route). Both are for phase 124.
- The suggested amount is everything still refundable; no shop rule for it exists.
- Owner questions: proof of delivery, failed attempts limit, cash shortage, late wallet payment, riders and orders lists.
- Run CI once: migrations 39 to 51 are still untested.
