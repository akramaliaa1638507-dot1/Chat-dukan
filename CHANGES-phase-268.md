# Phase 268: shared prompts, part 3 of 3 (web screen), and CI fix

## CI fix (run #241)
- 3 isolation tests got 429. The test raised the ip, user and shop limits but not `authFailures` (100 per 15 minutes). 70 shop and 32 user GET routes send 102 signed-out calls; phase 267 added routes and crossed the limit.
- Fix: the test now raises every rate limit policy. No production code changed for this.

## Built
- Web screen `/admin/ai-setup`: models (price typed as a normal amount), routes, shared prompts (create, edit, send to check, back to draft, approve, make live, take out of use).
- Shows which routes are still missing for prompt checks, and warns when `company_assistant` is not ticked on them.
- Shared form rules with 4 tests, endpoints, hooks, English and Urdu texts, two missing error texts.

## Tested
- The 4 new tests (node test runner with a small vitest stand-in). Translation keys match. Limiter behaviour reproduced.

## NOT tested
- Real vitest, typecheck, lint, web build, CI. The screen was never opened in a browser.

## Open
1. No menu link: open `/admin/ai-setup` by address.
2. Production: 100 refused or missing tokens from one IP in 15 minutes blocks signed-in users on that IP too (carrier NAT). Owner to decide.
