-- Phase 130 (old name 39B, part 1; migration 53): one open AI refund request per payment. Forward-only. Written without a database: NOT run yet.
-- docs/05 section 8.5, decision D12: a retried or double fired run of the assistant must never leave two open requests for one payment. The refund service already gives every AI request the key
-- `refund_req:<payment id>` (a repeat returns the request that exists) and locks the payment; this index is the second line of defence in the database.
-- Only the AI's requests are limited: a person may still open more than one request for a payment (two partial refunds), as before. A request that was approved, rejected, completed or failed no longer
-- counts; the key still makes the assistant's request for one payment a single request for good (a person can open another).
-- No data is changed. No row can break the index: the AI could not create refund requests before this phase.
create unique index refunds_one_open_ai_request_per_payment on public.refunds (shop_id, payment_id)
  where status = 'requested' and requested_by_type = 'ai';
