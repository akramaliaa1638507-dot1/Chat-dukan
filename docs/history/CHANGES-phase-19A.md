# CHANGES-phase-19A.md

Phase 19 was split in two at the owner's choice (it would not fit one reply). 19A is the database, the backend and the privacy work. 19B (web and mobile screens) is pending. Nothing was built, installed or run (owner testing policy). Checked only by reading and by one compiler pass without dependencies (see the last section).

## What was added
1. Migration 17 `supabase/migrations/20261113120000_customers_conversations.sql`: tables `customers`, `customer_addresses`, `channel_identities`, `conversations`, `message_media` (metadata only), `messages`; three triggers (message insert moves inbox order, unread count and re-opens; delivery moves forward only; anonymized customers are frozen); address cap of 10; `private.link_webhook_event_customer`; foreign keys of `consent_records`, `data_requests`, `private.webhook_events` onto customers; `memberships (shop_id, id)` key. All links are composite (shop_id, id) keys.
2. Shared: `schemas/customers.ts`, `schemas/conversations.ts` (strict requests, page and detail shapes). No client hooks or endpoints yet (19B).
3. Backend `modules/customers` (repo, service) and `modules/conversations` (repo, service, `inbound.ts` with `recordInbound`: one transaction, per customer limits, idempotency, race retry, provider event link).
4. Routes `/v1/shops/:shopId/customers` (7) and `/conversations` (6); mounted in `app.ts`, wired in `server.ts`.
5. Rate: policies `customers`, `conversations`, `customerInbound` (soft), `customerInboundHard`; principal kind `customer`; handlers `limits.customers`, `limits.conversations`.
6. Privacy: `pgCustomerDirectory` replaces `noCustomerDirectory`; handlers `message_media`, `conversations`, `customers` (registered in that order); retention targets `chat_messages`, `chat_media`; data map has the six tables (moved out of PLANNED).
7. Jobs: new scheduled queue `maintenance.retention` (03:50 UTC, 11th queue): catalog, isolation registry, `createMaintenance` (optional `retention` dependency), `worker.ts`.
8. Isolation: six tables, 13 routes, two mounts in the registry; six rows in `isolation_suite.sql`; HTTP matrix seeds a customer and a conversation with the same ids in two shops.
9. SQL: `supabase/tests/customers.sql` (new, in `run-all.sh`), `privacy.sql` changed (creates a real customer first because of the new foreign keys).
10. Tests written: `customers/service`, `conversations/service`, `conversations/inbound`, `conversations/chat.guard`, `privacy/chat-privacy`, `routes/customers`, `routes/conversations`, retention cases in `jobs/maintenance`; fake `test-support/fake-chat.ts`; expectations updated in `privacy/handlers.test.ts` and `privacy/data-map.guard.test.ts`.
11. Docs: docs/01 section 31, docs/02 section 37, docs/03 section 32, docs/06 (row 19A, risk 12), supabase README, brief (rows 19A and 19B, items 142 and 152 updated, items 154 to 168, log).

## Fixed while checking (outside the phase, found by the compiler pass)
`jobs/maintenance.ts`: three tasks (stock expire, stock drift, key re-wrap, from phase 18) returned a union of object shapes that does not fit `Record<string, number>` (error TS2322 in strict mode). Added the return type `Promise<MaintenanceSummary>` to each task. Behavior unchanged. The new retention task has it from the start.

## Exceptions (written reason)
1. No screens, no hooks, no endpoints for the client: they are 19B.
2. No file deletion: a transaction cannot delete a file and no bucket exists. Erasure and expiry mark media `pending_delete` (brief item 154, OPEN, must be built before real customers send media).
3. No sending: a member reply is stored `queued` (adapters are phases 21 and 22). `recordInbound` has no caller yet and starts no AI (no handler before 33A).
4. No new permission (brief item 157). No search beyond name and stored number.

## Owner decisions needed (also in the brief)
Items 154 (storage deletion job), 156 (PostgreSQL 15 or newer), 157 (customer permissions), 158 (AI steps back when a member replies), 159 (limit values), 160 (erased person writes again = new customer).

## Check first when you run it
1. Apply migrations 15, 16 and 17 in order on a local database, then `supabase/tests/run-all.sh` (most likely first failure: `on delete set null (column)` needs PostgreSQL 15).
2. `pnpm install`, `pnpm typecheck`: look at `test-support/fake-chat.ts` and the Zod types in the new routes first.
3. `chat.guard.test.ts` reads source text with regular expressions; if it fails, read the message before changing the code.
4. With a real database, call `recordInbound` twice at once for a new person: expect one customer, one thread, one message.

## What the compiler pass did and did not prove
Global TypeScript 6.0.3 over `backend/src` with the shared package mapped and no installed dependencies (zod, express, pg, vitest missing): no syntax errors in any new file, no structural errors in the repos, services, fake or privacy files. Everything that depends on the missing packages was NOT checked (Zod inferred types, Express handler types, test frameworks). It found the maintenance error above. Not a test run.
