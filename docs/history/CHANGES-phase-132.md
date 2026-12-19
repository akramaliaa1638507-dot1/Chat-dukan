# Phase 132 (old 39B part 3): web set-up screen, level 2 and the refund limit
No migration. NOT run (no node_modules): vitest, typecheck, lint, knip, playwright. The panel was never compiled or rendered.

Changed:
- frontend/app/assistant-setup-panel.tsx: level 2; LimitedToolRow with the amount box.
- shared/src/ai-setup/api.ts (+test): `currency` in the answer.
- backend/src/modules/ai/setup/repo.ts, service.ts, fake repo, service.test.ts: shop currency.
- shared/src/api/endpoints.ts, hooks/use-assistant-setup.ts: optional limits.
- shared/src/i18n/resources/en.ts, ur.ts: 8 texts.
- shared/src/ai-recommendations/screens.guard.test.ts: web and phone checks split.

Still open: phone screen (phase 133).
