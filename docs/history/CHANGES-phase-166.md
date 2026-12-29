# Phase 166: Telegram secrets, inbound handler, one bot per shop (MIGRATION 64). Node smoke run passed; vitest and SQL NOT run.
New: supabase/migrations/20261227120000_telegram_bot_unique.sql; supabase/tests/telegram_bot_unique.sql; backend/src/modules/telegram/{credentials,handler}.ts and credentials.test.ts, handler.test.ts
Changed: supabase/tests/run-all.sh, backend/src/modules/telegram/{provider,index}.ts, backend/src/worker.ts, backend/src/telegram.guard.test.ts, docs/14-telegram.md, PROJECT-BRIEF.md, this file.
Not wired on purpose: server.ts and the provider registry (phase 167).
