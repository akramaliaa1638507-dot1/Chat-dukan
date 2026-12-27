# Phase 207: inbound email parsing

## Built
- `modules/email/inbound.ts`: webhook provider (not registered), form parsing, secret check.

## Tested
- Node smoke run of one parsed mail and the From check.

## NOT tested
- Vitest, typecheck, lint, a real SendGrid request. CI for 183 to 207, migrations 72 to 79.

## Open
- Route, shop lookup, message creation, rate limits (208). Limits listed in docs/20.
