# CHANGES: Phase 5, account recovery, email verification and second factor (B W M)

Status: WRITTEN, not built, not typechecked with the real toolchain, not run against Supabase or a database. Same state as phases 2 to 4B (no internet in the sandbox, so no install, build or app run).

Dependency check before starting: Phase 5 needs phase 4A (auth adapter, sign-in screens, token verifier) and 4B (profiles, `loadProfile`, RLS). Both exist in the ZIP. No unresolved blocker prevents writing Phase 5. The unresolved items that prevent RUNNING it are the old owner actions (Supabase project, migrations applied, CI), unchanged.

## 1. What was built

Same ZIP also records AI architecture revision 3 (docs only): D12 (AI refund requests stay level 2 bounded writes, with authorization, duplicate-request protection and audit mandatory), D13 (no interim Company AI page), D14 (manual hosting and vendor cost entry, table `platform_cost_entries` in phase 33D) are final; D1 to D11 keep their defaults. Phase 8A was reviewed: not split, trimmed by moving tables to the phases that first use them. Files: docs/05, docs/01 section 17.5, brief.

Phase 5, shared (`shared/src`):
- `auth/mfa.ts`, `auth/mfa-ops.ts`: pure parsing of Supabase answers, TOTP code cleaning, the shared second-factor logic (state, enroll with removal of abandoned attempts and unique device names, verify, remove) behind a small interface, so web and mobile share one tested implementation.
- `auth/cooldown.ts`, `auth/password.ts` (length checked in UTF-8 bytes), `auth/gate.ts` (what to show after sign-in, closed until the server answers).
- `auth/failure.ts`: 9 new stable codes mapped from Supabase error codes; `auth/adapter.ts`: 8 new methods.
- `schemas/me.ts` + `api/endpoints.ts`: `GET /v1/me/security` schema and client.
- Hooks: `useSecurity`, `useAccessGate`, `useMfaState`, `useMfaActions`, `useResendCooldown`; `AuthProvider` exposes the new methods.
- English and Urdu texts (119 keys each, identical key sets).

Backend:
- `aal` read from the verified token (only exactly `aal2` counts).
- `IdentityStore.getAccountSecurity` (PostgreSQL via `private.account_security`, in-memory fake for tests).
- `auth/security.ts`: `decideAccess` (pure rule), `loadSecurity`, `enforceSecurity`, `requireAal2`.
- Routes: `/v1/me` and `/v1/me/security` stay open to password-only or unconfirmed sessions; every other `/v1` route is closed with `401 mfa_required` (accounts that have a second factor) or `403 email_not_verified`. Checked on every request, after the disabled-account check.
- Config `REQUIRE_VERIFIED_EMAIL` (default true). `me.ts` split into `meRouter` and `meShopsRouter` (paths unchanged).

Database: migration `20261031120000_account_security.sql` (one function, no table, no RLS change); `supabase/tests/account_security.sql` (8 checks); 6 guard tests added to `backend/src/db/seed-sync.test.ts`.

Web: forgot password, resend confirmation with wait, `/auth/reset` page (asks the second-factor code first when enrolled), MFA panel (QR code, key, add, remove), code screen, `AccessGate`.
Mobile: same screens; reset email link opens the web page (documented exception); enrollment uses "open in authenticator app" and a typed key (no QR on a phone, no new dependency).

Docs: docs/02 section 23, docs/03 section 17, docs/01 section 18, supabase/README, frontend and mobile READMEs, brief (row 5, assumption 17, open items 40 to 47, log).

## 2. Tests and checks actually run

Real vitest, jose, express, supertest, Next, Expo and the Supabase SDK are not installed here. To still run what can run, I used a stand-in runner (a tiny shim that maps the vitest functions to Node's built-in test runner; it is NOT part of the project and not in the ZIP):
1. Shared: `mfa.test.ts`, `mfa-ops.test.ts`, `flows.test.ts`: 43 checks, 43 passed. They cover parsing, code cleaning, enrollment cleanup and unique naming, error mapping, cooldown, password byte length (Urdu 2 bytes, emoji 4), and the access gate.
2. Backend: `access.test.ts` (6) and `middleware.test.ts` (8): 14 checks, 14 passed. They call the middleware directly with plain objects and cover every combination of token level, second factor and email state, fail-closed behavior and `requireAal2`.
3. One of my own tests had a wrong expectation (a base-36 time suffix); the test was corrected, not the code.
4. Translation key parity: English and Urdu both 119 keys, identical, none empty (script).
5. SQL guard regexes from the 6 new `seed-sync` tests were run against the real migration files with a Node script: all true.
6. Stub typecheck: `tsc` over shared, backend, web and mobile with every third-party package replaced by an empty `any` stub. It found one real mistake (an existing test that built a token without the new `aal` field; fixed in `identity.test.ts`). All remaining output comes from the stubs themselves (missing library types, `process`, React `key`). This is NOT a real typecheck: errors that depend on real library types are hidden.
7. ZIP integrity and a file-by-file diff against the previous cumulative ZIP (only the files listed above changed or were added).
8. No em dashes in changed documents.

## 3. NOT run or verified

- `backend/src/auth/security.test.ts` (HTTP-level tests with real signed tokens), all older backend and shared tests (including `auth.test.ts`, `identity.test.ts`, `seed-sync.test.ts`, `i18n.test.ts`), the real typecheck, lint, build, CI, both apps, every screen.
- Migration 4 and `account_security.sql` on a database. Names of Supabase's `auth.users.email_confirmed_at` and `auth.mfa_factors` columns are from memory.
- Every Supabase SDK call and error code used (listed in brief item 40), the `aal` claim, redirect URL behavior, whether updating a password requires aal2 for enrolled users, `signOut({scope:"others"})`.
- Urdu texts (written by Claude, unreviewed). Reset email delivery. The reset page opened from a real link. Phone behavior of "open in authenticator app".
- Whether adapting the real SDK methods to `MfaApiLike` type-checks (written to be safe, not checked).

## 4. Problems still open

1. Old blockers unchanged: no Supabase project, migrations 1 to 4 never applied, CI never reported for phases 2 to 4B, mobile never opened on a phone.
2. LOCKOUT RISK: TOTP has no recovery codes. Losing the only device locks the user out until you remove the factor by hand. Mitigation in the app: warning and several devices allowed. Decision needed before launch (own recovery codes, or required second device for owners).
3. Owner actions: enable TOTP in Supabase, add `<web>/auth/reset` to redirect URLs, set `EXPO_PUBLIC_WEB_URL`, connect custom SMTP before real users.
4. Found, not changed: the old sign-up password rule counts characters, not bytes (a long Urdu password can pass the form and be refused by Supabase). Fix patch if you agree.
5. Cost: two database queries per request (profile, security). Merge later if measurements ask.
6. Phase 5 default choices need your confirmation (brief assumption 17).
7. Decisions D1 to D11 still use defaults; no new blocking decision was invented.

Phase 6 was not started.
