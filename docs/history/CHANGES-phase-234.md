# Phase 234: Paddle adapter

## Built
- modules/billing/paddle.ts (signature check, subscription events), webhook.ts, route /webhooks/billing/:provider, migration 89, tests, .env.example.

## Tested
- Syntax check of the changed files and the security scan.

## NOT tested
- Typecheck, lint, vitest, migration 89, a Paddle sandbox, CI.

## Open problems
1. Built from Paddle's public docs read through search; custom_data on the subscription must be checked in the sandbox.
2. No checkout yet (235), so no real event can carry a shop id from the app.
3. Paddle approval is still unknown.
