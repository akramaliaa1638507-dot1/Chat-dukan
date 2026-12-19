# Phase 135 (old 39B part 6): the note tool is grantable, count limit on both screens
No migration. NOT run (no node_modules): vitest, typecheck, lint, knip, Expo, device.

Changed:
- shared/src/ai-setup/api.ts: catalog entry, `max_notes_per_day`, union limit schema, `parseCountText`.
- shared/src/api/endpoints.ts, hooks/use-assistant-setup.ts: limits is any limit record.
- frontend/app/assistant-setup-panel.tsx and mobile/src/components/assistant-setup-panel.tsx: one row for money or count limits.
- shared/src/i18n/resources/en.ts, ur.ts: 3 texts.
- Tests: api, service, catalog, note migration guard, route guard, screens guard.
- conversation-notes.ts comment, PROJECT-BRIEF.md.

Still open: nobody can read the notes yet (phase 136).
