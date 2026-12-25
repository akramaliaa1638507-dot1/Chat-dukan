# 15. Courier booking (old phase 40; new phases 170 to 176 and the real adapters)

Status: **phase 170 (the tables) is written, NOT run.** Phases 171 to 176 are not built. No real courier adapter exists: every courier's API must be read from the courier's OWN
documents first (brief items 3 and 9); until then only a fake adapter for tests can be built.

## What already exists
- `backend/src/logistics` (phase 40A, migration 11): rate cards, serviceability, deterministic courier selection, delivery policy, quotes, selection records and the booking recovery
  RULES (`recovery.ts`: "a timeout is not a failure"; an uncertain booking is first looked up, never booked again).
- `deliveries` (phase 116, migration 49): the delivery state machine; a delivery with method `courier` already has `courier_key`, `tracking_number`, `external_shipment_id`.

## Split of old phase 40 (rule 2, announced in phase 170)
| Phase | What | Status |
|---|---|---|
| 170 | Migration 65 `20261228120000_courier_booking.sql`: `delivery_jobs` (one live job per courier delivery), `booking_attempts` (our idempotency reference, the move table of `recovery.ts` repeated by a trigger, one open attempt per job), `tracking_events` (append only, one per courier event id). Worker writes, API reads, no personal data. SQL test `supabase/tests/courier_booking.sql`, guard test `backend/src/modules/courier-booking-migration.guard.test.ts`, isolation registry, privacy map, isolation suite. | written, not run |
| 171 | The booking port (booking, lookup by our reference), a FAKE adapter for tests, the repo and service that use `recovery.ts`. Cancel and tracking mapping are left to 173 and 174 | written, not run in CI |
| 172 | The booking worker: dispatch event, one attempt per call, uncertain then lookup, retry or switch courier, hold for a person, the reliability job | worker written, not run (no automatic courier switch by owner decision; reliability job after 173) |
| 173 | Courier webhooks through the inbox (phase 17) and the reaction of the delivery to tracking events | written, not run |
| 174 | Routes: dispatch, approve, cancel, list jobs, courier settings and policy | written, not run (no connect route) |
| 175 | Screens on the web (after a mockup the owner approves) | written, not run |
| 176 | Screens on the phone were built with 175. This number is used for the courier reliability job (left over from 172) | written, not run |
| later | The first REAL courier adapter (which courier first: owner decision; blocked until the courier's documents and a test account exist), then one phase per courier | blocked |
Estimate: 7 phases for old 40, then 1 or 2 per real courier. Old 40B (the logistics exception agent) comes after.

## Decisions in migration 65 (confirm or change)
1. Only the worker writes. A merchant's "dispatch" or "cancel" will be an outbox event that the worker handles (phase 172 and 174), like the replies of the AI.
2. A job exists only for a delivery whose method is `courier` (trigger CD164).
3. `delivery_jobs` and `booking_attempts` are never deleted directly; they go with their delivery or shop (cascade).
4. Tracking events are only stored here. The delivery changes from them in phase 173.
5. No address, name or phone is stored: the address stays in the order and goes to the courier at booking time.
6. `selection_id` is a plain id (no foreign key), because the selection records may be purged on their own schedule.

## Open
1. Written without a database. First real run: the SQL test, then fix. The last test step (deleting a delivery to see the cascade) may be blocked by a guard of the deliveries table: if so use a shop delete or a replica-role delete there.
2. `attempts_made + 5` and the limits 1 to 5 attempts, 10 at most, are first guesses.
