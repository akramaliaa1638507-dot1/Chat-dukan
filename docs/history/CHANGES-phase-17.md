# CHANGES-phase-17.md

Phase 17: webhook ingestion framework (B). Written, not built or run. Under the owner's testing policy NOTHING was executed: no tests, no migration, no build, no deployment. Everything below was checked only by reading.

## What was added
1. Migration 15 `supabase/migrations/20261111120000_webhook_inbox.sql`: table `private.webhook_events` (unique per provider and dedupe key, verified only, shop and account tied together, raw body not stored, row level security) and six narrow functions: `resolve_integration_account`, `accept_webhook_event` (API role), `claim_webhook_events`, `complete_webhook_event`, `fail_webhook_event`, `purge_webhook_payloads` (worker role).
2. Backend `webhooks/`: provider contract (`provider.ts`), constant time HMAC verifier with replay window and secret rotation (`signature.ts`), registry that checks each provider at start and is EMPTY (`registry.ts`), environment secret resolver (`secrets.ts`), inbox repo (`repo.ts`), ingest service (`service.ts`), processing API for phase 18 (`inbox.ts`).
3. Route `routes/webhooks.ts`: `POST /webhooks/:provider` (raw body, 200 only after the event is stored) and `GET` for challenges. Not under `/v1`, mounted before the global per-IP limit and every JSON parser. New limits `webhook` and `webhookFailures` (a budget for refused requests only).
4. Isolation: new route scope `provider`, new table classified, SQL suite registry row, privacy handler `webhook_events` and its data map entry (the planned entry was replaced).
5. Tests written: `signature.test.ts`, `registry.test.ts`, `service.test.ts`, `inbox.test.ts`, `webhooks.guard.test.ts`, `routes/webhooks.test.ts`, `webhook-events-handler.test.ts`, `supabase/tests/webhooks.sql`; existing privacy tests updated for the second handler. Test doubles: `fake-webhooks.ts` (in-memory inbox, made-up providers, signing helpers).
6. Docs: docs/01 section 29, docs/02 section 35, docs/03 section 30, docs/06, supabase README, the brief (row 17, assumption 30, items 140 to 145, log). The phase 16 report moved to docs/history.

## Exceptions (written reason)
Backend only, as the phase table says (B). No web or mobile screen.
