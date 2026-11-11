# CHANGES: Phase 10, onboarding wizard with defaults (B W M)

Status: WRITTEN, not built, not typechecked with the real toolchain, not run against a database, no screen ever rendered or opened on a phone. Same state as phases 2 to 9 (no internet in the sandbox).

Dependency check: phase 10 needs shops and roles (4B), the human-only guard (8A), retention and consent tables (9) and the shared registry with country packs (3). All are in the ZIP. It does NOT have Settings (phase 11), so the wizard answers that have no home yet stay in their own table.

## 1. What was built
Shared (`shared/src/onboarding`): the wizard as data. Ten steps (languages, currency, channels, payments, ordering, delivery, AI provider, notifications, retention, terms), one strict schema per step, per-country defaults from the country pack, validation against the shop's own country, `resolveAnswers` (defaults for steps never answered, except explicit steps), navigation helpers, `toggleChoice` with the "decide later" rule, amount text helpers, `newIdempotencyKey`. State schema, endpoints, hooks, English and Urdu strings.
Rule (brief 3.8): one question per step, defaults already chosen so "Next" works through everything, EXCEPT connecting accounts, payment details and terms and privacy: never chosen for the merchant and enforced on the server (finishing is refused until the merchant saved an answer, terms must be accepted for both texts, nothing is ticked at the start, outside accounts are never pre-selected).
Database (migration `20261104120000_onboarding.sql`): `shop_onboarding` (answers, frozen after completion, person only), `private.complete_onboarding` (the only way to leave `onboarding`: checks shop, membership and `settings.write`, sets language and currency), `private.request_keys` (create-shop idempotency).
Backend: onboarding service and repo, routes `GET /`, `PUT /steps/:step`, `POST /complete` under `/v1/shops/:shopId/onboarding` (`settings.write`, own limit). Completion is one transaction: retention saved, terms and privacy acceptance recorded as consent, answers frozen, shop active, audit `onboarding.complete`; any failure undoes all of it. `POST /v1/shops` takes an optional `Idempotency-Key` (brief item 23 closed).
Web and mobile: `OnboardingGate` and a generic wizard (one component per platform, driven by the shared step data) shown instead of the normal screens while the active shop is in onboarding; the create-shop forms send a fresh key per attempt.
Tests and docs: `supabase/tests/onboarding.sql`, isolation registry (2 tables, 3 routes, mount) and personal data map extended, docs/01 section 22, docs/02 section 27, docs/03 section 23, READMEs, brief (row 10, assumption 23, items 82 to 87, item 23 closed, log). Phase 9 report moved to `docs/history/`.
No new dependency.

## 2. Tests and checks actually run
Stand-in runner (vitest shim on Node's test runner plus `tsx`, zod 3.23 instead of 4; not in the ZIP):
1. New and passed (59): shared spec 29 (every default valid for every country, every bad answer refused, resolution), UI helpers 7, amounts 3, onboarding service 15 (all or nothing, explicit steps, frozen), onboarding repo mapping 5.
2. Re-run and passed: every earlier runnable test, the translation parity test, the isolation guards and data map guards (they now cover the new tables and routes), the migration guardrails.
3. Mutation check: removing a route from the isolation registry made its guard fail, as it should.
4. Stub typecheck (packages replaced by `any`): no error besides stub noise (one real type nit in a test was fixed). NOT a real typecheck. Web and mobile components and hooks were not typechecked.

## 3. NOT run or verified
- `onboarding.sql` and the extended `isolation_suite.sql` on a database; migration 8 never ran (SQLSTATE codes, the definer function and the frozen trigger are from memory).
- `routes/onboarding.test.ts` (including the idempotency tests) and `isolation.http.test.ts`: need supertest and jose.
- Both wizard screens, the changed create-shop forms, the shared hooks and translations in a browser or on a phone; Next.js and Expo builds; real zod 4; real typecheck, lint, CI.
- Not built (later): settings screens to change answers afterwards (phase 11), copying the answers to real tables (phase 11), connecting channels and payments (phases 17, 22, 34 and later), the real terms and privacy texts, cleanup of old idempotency keys.

## 4. Problems still open
1. Old blockers unchanged: no Supabase project, migrations 1 to 8 never applied, CI never reported, web and mobile never opened.
2. Owner action: run migration 8 and `supabase/tests/run-all.sh` on a local Supabase.
3. Confirm the defaults in brief assumption 23, especially the automatic order limit (PKR 5,000 is still an unconfirmed assumption), the order and wording of the ten steps, and that "decide later" counts as an explicit answer.
4. The terms and privacy texts do not exist: the acceptance is recorded against draft labels. Publish real texts before the first paying customer (brief 3.1).
5. Urdu strings (this phase and phase 9) need a native review.
6. Still open from earlier phases: master key backup decision (item 49), `TRUST_PROXY_HOPS` in production (item 58), SQL suites not in CI (item 65).

Phase 10 complete. Write next for phase 11.
