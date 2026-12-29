# Phase 257: web and phone error reports

## Built
- `POST /v1/client-errors/report` (signed-in only, rate limited): forwards to Sentry through the server. No new package, no Sentry key in the apps, nothing stored, no migration.
- Web: crash listeners and an error screen (`app/error.tsx`). Phone: global error handler and an error screen.
- The device never sends the error message. At most 5 reports per app start, the same crash once. Separate server limit of 30 a minute.

## Tested
- Syntax check of the changed TypeScript files (no errors).
- The client error and reporter tests run with a small stand-in for vitest: 7 of 7 passed.

## NOT tested
- Typecheck, lint, vitest, web build, mobile bundle, a phone, CI. No real Sentry project.

## Open problems
1. Crashes before sign-in, on public pages and in the chat widget are not sent (on purpose: no open endpoint).
2. Unhandled promise errors in the phone app and errors on the Next.js server side are not sent. Native (Java, Swift) crashes are not sent.
3. No source maps: code places point to built files.
