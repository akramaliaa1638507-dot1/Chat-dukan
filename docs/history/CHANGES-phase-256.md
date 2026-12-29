# Phase 256: request logs and server error reports

Web and phone error reports became phase 257 (they need their own libraries); AI metrics moved to 258.

## Built
- One log line per request: request id, method, path with ids replaced, status, time. No query, body or headers. `/health` is not logged.
- Server errors to Sentry without the SDK (no new package): unhandled API errors, jobs that gave up, failed scheduled jobs, crashes.
- Error messages are never sent to Sentry. Only the error class, code places and short tags. At most 30 a minute per process.
- New optional setting `SENTRY_DSN` (API and worker). No migration.

## Tested
- Syntax check of the changed TypeScript files (no errors).
- The new report and log tests run with a small stand-in for vitest: 6 of 6 passed (one test was corrected first).

## NOT tested
- Typecheck, lint, vitest, build, CI. Nothing was sent to a real Sentry project. The envelope format follows Sentry's developer docs as found by search, not tried.

## Open problems
1. No web or phone error reports yet (257).
2. Without source maps the code places point to the built files.
3. An API answer with a server error can be up to 2 seconds slower while the report is sent.
4. The server's own log still holds the error message (as before this phase).
