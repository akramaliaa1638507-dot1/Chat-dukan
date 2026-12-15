# Phase 112 (old name 38, part 3): refund service

Date: 2026-12-10. Owner wrote: "Next". No migration, no route.

Old phase 38 is now five phases: 110 rules (done), 111 tables (done), 112 refund service (this), 113 return service, 114 routes of both. Later numbers moved forward by 1.

## 1. What was built

`backend/src/modules/refunds/`: schemas (strict), repo (SQL, every statement names the shop), service, index, tests.

- `open`: merchant, system or AI, each in its own name. The payment row is locked, the amount rule is checked, the AI is limited to 10 a day.
- `approve`, `reject`: merchant only. Approval checks the amount again with the payment locked.
- `complete`: merchant only, with the statement "money returned". The payment moves through the database trigger.
- `fail`: merchant or system, with a reason.
- Reads: one refund, by payment, by order.
- Every refund is manual today (no provider can refund yet).
- `knip.json` ignores `refunds/index.ts` until the routes use it.

## 2. What was tested

Plain stand-in for vitest (not the real vitest): 25 of 25 (service with an in-memory repo, guard test over the service text). Typecheck of the module had no error, but zod could not be resolved here, so the schema types were not checked.

## 3. What was NOT tested

Real vitest, lint, knip, the SQL against PostgreSQL (nothing of phases 39 to 47 has run on a database), the service against a real database.

## 4. Problems still open

- Nothing opens a refund request by itself when a paid order is cancelled. Should phase 114 do that (a request for the merchant to approve)?
- AI limit of 10 a day is still only a proposal.
- Return window setting still missing (phase 113 adds it; default 7 days unless you say otherwise).
