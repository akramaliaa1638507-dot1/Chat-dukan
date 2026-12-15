# Phase 122 (old name 39A, part 2): insight tools of the merchant AI

Date: 2026-12-13. Owner wrote: "Next". Backend only. No screen. One column added to migration 50 (not applied anywhere yet).

## 1. What was built

- `backend/src/modules/ai/tools/insights.ts`: five read tools (`shop.sales_summary`, `shop.payment_overview`, `shop.cod_cash_overview`, `shop.refund_overview`, `shop.delivery_overview`). Input: a period of 1 to 366 days, strict. They call the reports of phase 121 and compute counts, sums, averages, percents and ages in code. Amounts stay in minor units with currency; figures keep their state (a waiting payment is not money received). No id, name or free text reaches the model.
- Each tool needs the permission of the data it reads (orders.read, payments.read, delivery.read).
- `worker.ts` registers them once at startup. The API does not.
- Fixed: the payments report had no currency; `ai_report_payments` now groups by currency.
- Docs: docs/02 section 82, docs/06 row 122, brief item 443.

## 2. What was tested

Plain stand-in (not vitest, zod 3): 22 tests pass (14 tools, 8 migration guard). Strict tsc on `insights.ts` clean. One test arithmetic mistake of mine was found and fixed.

## 3. What was NOT tested

Real vitest, lint, knip. The migration and its SQL test never ran on a database. No assistant run with these tools. Nothing from phases 39 to 122 ran in CI or on a database.

## 4. Problems still open

- BLOCKER: a shop must grant each tool to its assistant, and no route or screen creates grants yet. The tools exist, but nobody can switch them on. A small grants route or a default grant is needed (owner decides: in phase 124 or before it).
- Phase 123 next: drafting and refund recommendations. The reports hold no ids, so a recommendation needs its own decision on which ids the AI may see.
- Owner questions: proof of delivery, failed attempts limit, cash shortage, late wallet payment, riders and orders lists.
- Run CI once: migrations 39 to 50 are still untested.
