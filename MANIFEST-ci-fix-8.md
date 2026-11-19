# MANIFEST-ci-fix-8.md (do not commit this file)

Not built, not typechecked with the real dependencies (none installed here). I only ran tsc with the dependencies missing: it showed no error in the changed files, but it cannot check types that come from zod, so the real CI is the test.

Files (same path in the repo root):
1. shared/src/navigation/nav.ts
2. shared/src/i18n/resources/en.ts
3. shared/src/i18n/resources/ur.ts
4. shared/src/web-chat/web-chat.guard.test.ts
5. shared/src/registry/defaults.ts
6. shared/src/inbox/form.ts

Why: these are the 4 TypeScript errors of `pnpm --filter @chatdukan/shared build` (they were already there; the job only reached this step now because the SQL checks passed).
1. nav.ts line 59 plus en.ts and ur.ts: the nav type needs the label key `nav.web_chat` (same as the nav key), the dictionaries had `nav.webChat`. The dictionary key is renamed to web_chat in both languages, nav.ts uses it, and the web-chat guard test (line 120) asks for the new key.
2. registry/defaults.ts (2 errors, one cause): the currency of a country was a plain string; it is now checked with isCurrencyCode first (an unknown currency returns null, like an unknown country).
3. inbox/form.ts: the address country must be one of the known countries (isCountryCode) instead of "any 2 letters". An unknown code gives the field error country_code, as an empty one did before.

Warning: backend, frontend and mobile typecheck only after shared builds, so new errors may appear there. Send the Typecheck log next.
Commit message: fix(shared): TypeScript build errors
