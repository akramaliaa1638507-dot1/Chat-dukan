# CHANGES-phase-40A.md

Owner decisions, revision 4, and phase 40A (logistics foundation). Written, not built or run. Under the owner's testing policy no test, CI run, migration or deployment was executed in this stage.

## 1. Corrections to the roadmap and documents
1. Build order: 33A (shared runtime) before 26 to 28; 32 (image understanding) before 36. Numbers stay identifiers. Files: `PROJECT-BRIEF.md` (phase table, build order note, section 3.14), `docs/04-mvp-scope-and-implementation-plan.md`, `docs/05-ai-and-autonomous-systems.md` section 25. Because 36 is launch scope, 32 now follows it into the launch sequence (open item 113).
2. 33 versus 33D: the overlap was the AI price table and cost estimate. It is built once in 33; 33D reuses it and keeps every capability that was its own. 33C unchanged. (`PROJECT-BRIEF.md` rows 33 and 33D, docs/05 section 25.)
3. Stale statement fixed: docs/05 section 1 said no AI table existed; migration 6 (phase 8A) created them. Corrected against `supabase/migrations/20261102120000_ai_governance.sql`.
4. Preserved, not touched: 53A to 53D, 59 to 63, country packs, 11A, 33C, long-term memory scope of 33B. A note under the phase table says so.
5. Testing policy recorded in the brief (working rules) and in `docs/06-final-stabilization-checklist.md`.

## 2. Logistics foundation (new phase 40A)
1. `supabase/migrations/20261107120000_logistics_foundation.sql`: nine tables. Reference: `courier_provider_settings`, `courier_serviceability`, `courier_rate_cards`. Shop scoped: `shop_courier_rates`, `shop_courier_settings`, `shop_courier_reliability`, `shop_delivery_policies`, `delivery_quotes`, `courier_selections` (append only). RLS, grants, composite foreign keys, human-only triggers on settings, rates and policy, a trigger that refuses to enable an unreleased courier, rollback notes.
2. `backend/src/logistics/` (`types.ts`, `pricing.ts`, `selection.ts`, `recovery.ts`, `repo.ts`, `service.ts`, `index.ts`): rate card pricing in integer money, coarse request fingerprint (no personal data), deterministic provider selection with the merchant's weights and hard limits, alternative selection after a failure, quote expiry and single use, booking recovery rules (a timeout is never treated as a failure; lookup before any new booking), policy read and update with audit.
3. `backend/src/couriers/adapter.ts`: `QuoteRequest` (coarse), `findShipmentByReference`, capabilities `booking_lookup` and `idempotent_booking`.
4. Registered in `backend/src/isolation/registry.ts`, `backend/src/modules/privacy/data-map.ts`, `supabase/tests/isolation_suite.sql`.
5. Shared schemas for the policy and the price question: `shared/src/schemas/logistics.ts`.

## 3. What is NOT built, and why
1. `delivery_jobs`, `booking_attempts`, `tracking_events`, delivery status history, retry records: they need the `orders` table (34, 35) and delivery states (39). Creating them earlier would remove the foreign keys that protect integrity. They go into a migration after the orders migration (open item 109). This is the one place where the requested scope could not be met now; no other work was stopped.
2. Courier webhook events reuse the event inbox of phase 17 (not built yet).
3. No HTTP routes or screens for logistics yet (39 and 40).
4. No real provider, city, price or status map; no provider is named in code or seeds.
5. The Logistics Exception Agent (40B): defined in docs/05 section 25 only. It needs the agent kind `logistics_exception` added to three check constraints from migration 6 (open item 112).
6. Phases 14 and later are not started.

## 4. Tests: written, not run
`backend/src/logistics/rules.test.ts`, `backend/src/logistics/service.test.ts`, `backend/src/logistics/logistics.guard.test.ts`, `supabase/tests/logistics.sql` (added to `run-all.sh`), `backend/src/test-support/fake-logistics.ts`. They state what the code must do; they are unverified. Phase 13 files were extended earlier under a different policy (see `docs/history/CHANGES-phase-13.md`).

## 5. Existing functionality
Only additions, except: `couriers.test.ts` and the adapter file gained new capability names (the fake provider in that test is unaffected), the isolation registry, data map and isolation suite gained rows, and `PROJECT-BRIEF.md` and docs 01 to 05 gained text. No existing migration was edited.

## 6. Owner decisions genuinely needed
Only item 109 if you want delivery tables before orders (not recommended). Items 111 and 113 are for you to confirm.

Next numbered phase: 14 (CSV and Excel import), not started.
