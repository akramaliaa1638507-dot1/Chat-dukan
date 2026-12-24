# Phase 131 (old 39B part 2): level 2 and the refund limit in the assistant set-up
Backend and contract only. No migration, no screen. NOT run (no node_modules): vitest, typecheck, lint, knip, route test, SQL of setGrant.

Changed:
- shared/src/ai-setup/api.ts: level 2 settable; refund.request_create in catalog; ASSISTANT_TOOL_LIMITS, limitNamesOf, grantLimitsSchema; grant request takes optional limits; answer has limit_names, limits.
- backend/src/modules/ai/setup/repo.ts, service.ts: limits stored in ai_tool_grants.limits; on needs a limit, off clears it; usable needs all limits.
- backend/src/routes/ai-assistant-setup.ts: passes limits.
- shared/src/i18n/resources/en.ts, ur.ts: tool name, risk word, 3 error texts.
- Tests: api, service (new limits block), catalog, route, guard tests, screens guard.

Known wart: web and phone set-up panels not changed (phases 132 and 133).
