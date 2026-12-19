# Phase 139 (old 39B part 10): stock correction tool grantable, units limit on both screens
No migration. NOT run (no node_modules): vitest, typecheck, lint, knip, Expo, device.

Changed:
- shared/src/ai-setup/api.ts: catalog entry, `max_units_per_correction`, fourth limit shape, `limitCeilingOf`, `parseCountText(text, max)`.
- frontend/app/assistant-setup-panel.tsx and mobile/src/components/assistant-setup-panel.tsx: ceiling by limit name, units texts.
- shared/src/i18n/resources/en.ts, ur.ts: 3 texts.
- Tests: api, service, catalog, correction migration guard, route guard, screens guard.
- inventory-corrections.ts comment, docs/06, PROJECT-BRIEF.md.

Still open: the last tool of old 39B, the follow-up task (needs a tasks table).
