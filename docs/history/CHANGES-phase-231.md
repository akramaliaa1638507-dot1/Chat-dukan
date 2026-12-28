# Phase 231: web screen "Plan and usage"

## Built
- Web screen /dashboard/billing: plan, status, end date, use and limit per meter, warnings. Read only.
- Menu entry (web only until 232), shared API call and hook, English and Urdu texts, nav test updated.

## Tested
- Syntax check of the changed files only.

## NOT tested
- Typecheck, lint, vitest, build, the screen in a browser, CI.

## Open problems
1. From 230: the end of a paid period is not enforced and counters do not restart by themselves.
2. Paid plan names show as saved by the admin (no translation).
3. The Urdu texts need a check by a native reader.
