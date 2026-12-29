# Phase 160: account deletion routes (no migration). NOT RUN.
New: shared/src/account-deletion.ts; backend/src/modules/account-deletion/{repo,service,index,service.test}.ts; backend/src/routes/account-deletion{,.test,.guard.test}.ts
Changed: shared/src/index.ts, backend/src/app.ts, backend/src/server.ts, backend/src/isolation/registry.ts (4 route rows, mount /v1/me/delete), docs/13-account-deletion.md, PROJECT-BRIEF.md, this file.
