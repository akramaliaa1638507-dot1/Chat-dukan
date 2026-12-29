# Phase 269: a shared IP can no longer lock out signed-in people

## Built
- Before: 100 refused or missing tokens from one IP in 15 minutes gave 429 to everyone on that IP, valid users included.
- Now: `limitAuthFailures` only marks the request. `requireAuth` verifies it: a valid token passes, anything else gets 429.
- Tests and docs/03 updated.

## Trade-off
- A blocked IP still costs one token check per request, limited by the per-IP limit (600 per minute).

## NOT tested
- vitest, typecheck, lint, CI (no dependencies here).
