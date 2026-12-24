# Phase 143 (old 39B part 13): read and finish follow-up tasks
No migration. NOT run (no node_modules): vitest, typecheck, lint, knip, Expo, device.

New: shared/src/ai-followups/api.ts (+test), shared/src/hooks/use-ai-followups.ts, backend/src/modules/ai/followups/ (repo, service, index, service test), backend/src/routes/ai-followups.ts (+ route test, guard test).
Changed: backend app.ts, server.ts, isolation/registry.ts (two route rows); shared index, endpoints, hooks index; en.ts, ur.ts (conversations.followups); frontend/app/conversations-panel.tsx and mobile/src/components/conversations-panel.tsx (FollowupTasks); docs/06; PROJECT-BRIEF.md.

The follow-up tool is now whole: a shop grants it, the assistant creates, a person reads and finishes.
Next: a real run (tests, typecheck, migrations) before any new work.
