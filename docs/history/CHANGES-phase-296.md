# Phase 296: PKR amount from the USD price

Built: PKR suggestion on the manual payment form (web). Migration 20270223120000_billing_pkr_rate.sql. One unit test added.

Tested: syntax check of the changed TypeScript files only.

Not tested: typecheck, vitest, build, migration, the live page.

Open: apply the migration right after merge. Enter the PKR rate on the admin AI set-up page. The rate is not stored with the claim.
