# Phase 233: billing core for any payment provider

## Built
- modules/billing/provider.ts (interface), migration 88 (provider columns, price mapping, event list, apply function).
- A paid period now ends on its own (3 days extra). This closes the gap reported in 230.
- Brief and docs/23 updated: Paddle instead of Lemon Squeezy.

## Tested
- Syntax check of the changed TypeScript files and the security scan.

## NOT tested
- Typecheck, lint, vitest, migration 88, SQL tests, CI. Nothing is wired; no Paddle code yet.

## Open problems
1. Paddle's policy bans message app and SMS marketing products: approval is not certain.
2. Price mapping has no admin screen or API yet (235).
3. A closed shop does not cancel its provider subscription.
