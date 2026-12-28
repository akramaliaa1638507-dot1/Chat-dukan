# Phase 239: owner screen for paying by hand

## Built
- frontend/app/billing-manual.tsx inside /dashboard/billing, shared API calls and hooks, English and Urdu texts.

## Tested
- Syntax check of the changed files and the security scan.

## NOT tested
- Typecheck, lint, vitest, build, browser, CI.

## Open problems
1. No admin screen yet (240): claims are approved through the API.
2. The Urdu texts need a check by a native reader.
3. Payment instructions are one text, the same in both languages.
