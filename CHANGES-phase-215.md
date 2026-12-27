# Phase 215: Twilio SMS adapter

## Built
- `backend/src/modules/sms/twilio.ts` and its test. No migration. Not wired.

## NOT tested
- Typecheck, vitest, lint, CI for 183 to 215, migrations 72 to 81, a real Twilio account.

## Open
- Owner to confirm Twilio. Price and Pakistan sender name rules not checked. Next: 216 wiring.

## CI #223 fixes
- Typecheck, Lint, Database (migration 71) and 11 backend tests: fixed in code, NOT run. email-address owner/two-shop isolation checks are skipped (NOT_WIRED).
- CI #225: fixed tests/catalog.sql and tests/external_refs.sql (test errors). NOT run.
