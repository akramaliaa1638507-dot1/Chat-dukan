# Phase 136 (old 39B part 7): read the assistant's notes
No migration. NOT run (no node_modules): vitest, typecheck, lint, knip, Expo, device.

New: shared/src/ai-notes/api.ts (+test), shared/src/hooks/use-ai-notes.ts, backend/src/modules/ai/notes/ (repo, service, index, service test), backend/src/routes/ai-notes.ts (+ route test, guard test).
Changed: backend app.ts, server.ts, isolation/registry.ts (route row); shared index, endpoints, hooks index; en.ts, ur.ts (conversations.aiNotes); frontend/app/conversations-panel.tsx and mobile/src/components/conversations-panel.tsx (AssistantNotes); docs/06; PROJECT-BRIEF.md.

The note tool is now whole: a shop grants it, the assistant writes, a person reads.
