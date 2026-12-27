# Phase 200: connect Google (Sheets)

## Built
- API `/v1/shops/:shopId/google-sheets`: state, start, complete, disconnect. Signed state for one person and shop, 10 minutes.
- Refresh token stored encrypted; audit rows; error texts in English and Urdu; config `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`; docs/19.
- Tests written: `modules/google-sheets/connection.test.ts`. Isolation registry updated.

## Tested
- Parse (syntax) check of the changed files with `tsc --noResolve`. Nothing else.

## NOT tested
- Typecheck, vitest (the new tests have never run), lint, build, any call to Google. CI for 183 to 200, migrations 72 to 77.

## Open
- No screen and no callback page yet (202), so a merchant cannot connect.
- Nothing is written to a sheet yet (201).
- Disconnect revokes at Google and also cuts off another shop using the same Google account.
