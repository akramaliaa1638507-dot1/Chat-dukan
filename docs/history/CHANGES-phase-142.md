# Phase 142 (old 39B part 12): follow-up tool grantable, daily limit on both set-up screens
No migration. NOT run (no node_modules): vitest, typecheck, lint, knip, Expo, device.

Changed:
- shared/src/ai-setup/api.ts: catalog entry, `max_followups_per_day`, fifth limit shape.
- frontend/app/assistant-setup-panel.tsx and mobile/src/components/assistant-setup-panel.tsx: text key branch for follow-ups.
- shared/src/i18n/resources/en.ts, ur.ts: 3 texts.
- Tests: api, service, catalog, migration 57 guard, route guard, screens guard.
- followup-tasks.ts comment, docs/06, PROJECT-BRIEF.md.

Note: after this phase a shop can grant the tool and tasks get created, but nobody can read or finish them until phase 143.
