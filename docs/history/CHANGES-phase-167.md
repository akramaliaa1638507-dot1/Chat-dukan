# Phase 167: Telegram connect flow and wiring (no migration). Node smoke run passed; vitest NOT run.
New: shared/src/telegram.ts; backend/src/modules/telegram/{client,connection-repo,connection}.ts and client.test.ts, connection.test.ts; backend/src/routes/telegram-connection.ts; backend/src/telegram-connection.guard.test.ts
Changed: shared/src/index.ts, backend/src/{app,server,config}.ts, backend/src/isolation/registry.ts, backend/src/modules/telegram/index.ts, backend/src/telegram.guard.test.ts, backend/.env.example, docs/14-telegram.md, PROJECT-BRIEF.md, this file.
WARNING: leave PUBLIC_API_URL unset on the live system until phase 168 (the send job) is built.
