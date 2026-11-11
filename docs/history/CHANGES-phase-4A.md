# CHANGES phase 4A

Phase 4 was split because it would not fit one reply. 4A = accounts. 4B = shops, roles, SQL, RLS (not started).

## 1. What was built
- `shared/`: `AuthAdapter` interface, `AuthProvider` (clears query cache on user change), `useAuth`, `useMe`, `AuthFailure` with stable codes and `mapAuthError`, credentials schema, `GET /v1/me` schema and client call, English and Urdu auth text, error-code messages for auth.
- Backend: token verifier (jose, JWKS, ES256 or RS256 only), `requireAuth`, `GET /v1/me`, 401 problem+json with `WWW-Authenticate`, `SUPABASE_URL` setting (required in production, fail closed when missing), 10 auth tests.
- Web: Supabase adapter, sign-in and sign-up form, signed-in panel calling `/v1/me`, sign-out.
- Mobile: Supabase adapter with chunked Expo SecureStore session, same screens, `expo-secure-store` plugin.
- Docs: docs/02 section 20, brief (4A and 4B rows, open items 18 to 20), `supabase/README.md` owner setup steps.

## 2. What was tested
- Nothing was run. Read-only checks: JSON validity, import extensions, env variable style.

## 3. What was NOT tested
- Not installed, built, typechecked or run, including all new tests. Phase 2 and 3 CI results were never reported.
- No Supabase project exists, so no real token, sign-up, email confirmation or sign-out was ever tried.
- jose, Supabase SDK, expo-secure-store and url-polyfill versions are from memory. Supabase error codes and the JWKS URL path are from memory.
- Mobile SecureStore chunking and the AppState refresh handling were never run on a device.

## 4. Problems still open
- Owner setup in `supabase/README.md` (project, confirm email, JWT key type, environment values).
- Known gaps: disabled-user check (4B), password reset and MFA (phase 5), web session in browser storage, no extra login rate limits.
- Phase 2 and 3 CI result still needed; if red, that is a fix patch before 4B.
- Owner's computer question (brief section 9, item 11).
