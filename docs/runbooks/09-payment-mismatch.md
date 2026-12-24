# 9. Payment mismatch

Status: written from `supabase/migrations/20261206120000_payments.sql`, docs/05 sections 5.1 and 8.5. Not tried. Money is human-only: do not change payment rows by hand.

## Signs
A shop says a payment shows the wrong amount, status or order; a customer says they paid and it shows pending; a proof has flags such as `amount_mismatch`, `currency_mismatch`, `duplicate_transaction_id`; cash on delivery totals do not add up.

## First 5 minutes
1. Do not edit `public.payments`, `refunds` or order totals in SQL. The database refuses wrong moves on purpose (error codes CD097 to CD101 in that migration) and every change must leave an audit trail.
2. Ask the shop to hold the order (no dispatch) until a person has checked.

## Diagnose
1. Find the payment: by order id or the customer's phone. Fields: `status`, `amount_minor`, `currency`, `claimed_amount_minor`, `method_key` (`cod`, `gateway_link`, `manual_wallet`), `status_reason`, `proof_flags`.
2. Flags: `select id, order_id, status, amount_minor, claimed_amount_minor, proof_flags from public.payments where proof_flags ? 'amount_mismatch' or proof_flags ? 'currency_mismatch' or proof_flags ? 'duplicate_transaction_id';` (as the owner, read only).
3. Gateway payments: compare with the provider's dashboard for the transaction id; a webhook may not have arrived (runbook 1) or may be a dead letter (runbook 3).
4. Manual wallet proofs: the merchant reviews the proof; AI may only recommend. A confirmed payment with a mismatch flag means a person confirmed it: see who in the audit trail.
5. Duplicates: the same transaction id on two payments.

## Fix
Use the normal merchant or admin routes: re-review the proof, mark failed, or create a refund through the refund flow (refunds need a person with `refunds.approve`; execution is by the backend only). If our code did a wrong move, that is a bug: fix the code with a test, and correct the data only through the routes or a reviewed migration that writes audit rows.

## Verify
The payment, the order and the shop's cash overview agree; the customer is told the truth.

## After
If many payments are wrong, treat it as S1 (money). Add the case to the tests.

## Gaps
There is no reconciliation report against provider statements and no admin screen for payment disputes. The column set of `refunds` was not read for this runbook.
