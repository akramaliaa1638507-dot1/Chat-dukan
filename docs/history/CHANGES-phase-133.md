# Phase 133 (old 39B part 4): phone set-up screen, level 2 and the refund limit
No server change, no migration. NOT run (no node_modules): Expo build, device, vitest, typecheck, lint, knip.

Changed:
- mobile/src/components/assistant-setup-panel.tsx: level 2; LimitedToolRow with the amount box.
- shared/src/ai-recommendations/screens.guard.test.ts: web and phone checked the same way.
- PROJECT-BRIEF.md: items and state.

Both set-up screens (web 132, phone 133) can now set level 2 and the refund limit.
