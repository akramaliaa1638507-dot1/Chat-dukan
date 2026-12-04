# Phase 30: instruction box screens (written, not run)

The shop's instruction text is its own prompt version (phases 25A to 25C). This phase adds the screens on web and phone. No migration, no new route.

## New files
- `shared/src/api/prompts-endpoints.ts`, `shared/src/hooks/use-prompts.ts`
- `shared/src/instructions/logic.ts`, `logic.test.ts`, `screens.guard.test.ts`
- `frontend/app/dashboard/instructions/page.tsx`, `frontend/app/instructions-panel.tsx`
- `mobile/src/components/instructions-panel.tsx`

## Changed files
- `shared/src/index.ts`, `api/index.ts`, `hooks/index.ts` (exports), `navigation/nav.ts` and `nav.test.ts`, `i18n/resources/en.ts` and `ur.ts`
- `mobile/src/components/mobile-shell.tsx`, `docs/02` section 60, `docs/06`, `PROJECT-BRIEF.md` (items 320 to 322)

## Not built (on purpose)
Test chat (item 320), discount limit and return window (item 319).

## Not run
Typecheck, lint, build and the real vitest run. See brief item 322.
