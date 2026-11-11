# CHANGES: Phase 11, settings (B W M)

Status: WRITTEN, not built, not typechecked with the real toolchain, not run against a database, no screen ever rendered or opened on a phone. Same state as phases 2 to 10 (no internet in the sandbox).

Dependency check: phase 11 needs shops (4B), the human-only guard (8A), the wizard and its answers (10). All are in the ZIP.

## 1. What was built
- Database (migration `20261105120000_settings.sql`): `shop_settings` (order mode and limit, delivery methods, AI provider, notification channels), `shop_languages` (one dashboard language, customer languages), `private.update_shop_basics` (the controlled way to change name, time zone, default language and, during setup only, currency; re-checks shop, membership and `settings.write`).
- Backend: settings service, repo and routes `GET` (any member) and `PATCH` (`settings.write`) under `/v1/shops/:shopId/settings`; strict body, sections reuse the wizard answer shapes, checks against the shop's own country (languages, time zone), country never changes, currency locked after setup (409), suspended or closed shops refused (409), one transaction and one audit row (only the sections sent); `patch` added to the API client.
- Onboarding completion now writes the settings and languages tables (closes brief item 83 for those answers).
- Assistant autonomy: reserved. The contract carries `assistant: { available: false, autonomy_level: null }` and the screens show a disabled slot; the real setting is `ai_agents.autonomy_level` (human only) with the AI phases.
- Web and mobile: `SettingsPanel` (business, languages, orders, delivery, AI, notifications, assistant slot), reusing the wizard's field components, shown when the shop is no longer in setup and the person holds `settings.write`. Strings in English and Urdu.
- Tests and docs: `supabase/tests/settings.sql`, isolation registry (2 tables, 2 routes, mount) and personal data map extended, docs/01 section 23, docs/02 section 28, docs/03 section 24, READMEs, brief (row 11, new row 11A proposed, assumption 24, items 88 to 93, log). Phase 10 report moved to `docs/history/`.
- Item 24 (team invites and roles): NOT built. Recommendation recorded in the brief (item 89): a new phase 11A after 11, because invitations need the email sender, hashed invite tokens, an accept flow, custom roles and ownership transfer. Until then a shop has exactly one person. The owner decides.
No new dependency.

## 2. Tests and checks actually run
Stand-in runner (vitest shim on Node's test runner plus `tsx`, zod 3.23 instead of 4; not in the ZIP):
1. New and passed (26): settings service 13 (defaults, partial update, country checks, currency lock, inactive shop, all or nothing, audit content), settings repo mapping 6, shared settings schema 4, ordering draft helper 3.
2. Re-run and passed: every earlier runnable test, including onboarding service (now also checks the settings written at completion), isolation guards and data map guards, migration guardrails, translation parity.
3. Stub typecheck (packages replaced by `any`): no error besides stub noise. NOT a real typecheck. Web and mobile components, hooks and the client change were not typechecked.

## 3. NOT run or verified
- `settings.sql` and the extended `isolation_suite.sql` on a database; migration 9 never ran (SQLSTATE codes, the definer function, partial unique index are from memory).
- `routes/settings.test.ts`, `routes/onboarding.test.ts`, `isolation.http.test.ts`: need supertest and jose.
- Both settings panels and all hooks and strings in a browser or on a phone; builds; real zod 4; real typecheck, lint, CI.
- Not built: team invites, roles, ownership transfer (item 24), changing business country, changing the currency of an active shop, AI model and instructions, rules, delivery charge mode.

## 4. Problems still open
1. Old blockers unchanged: no Supabase project, migrations 1 to 9 never applied, CI never reported, web and mobile never opened.
2. OWNER DECISION: item 24. Do you want team invites now, as a separate phase 11A (recommended), or later?
3. Owner action: run migration 9 and `supabase/tests/run-all.sh` on a local Supabase.
4. Confirm the defaults in brief assumption 24 (country never changes, currency locked after setup, who may read and change settings).
5. Edits from two screens at once are last-write-wins per section.
6. Urdu strings (phases 9 to 11) need a native review.
7. Still open from earlier phases: master key backup decision (item 49), `TRUST_PROXY_HOPS` in production (item 58), SQL suites not in CI (item 65), real terms and privacy texts (item 84).

Phase 11 complete. Write next for phase 12.
