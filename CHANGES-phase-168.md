# Phase 168: Telegram send job (no migration). Node smoke run passed; vitest NOT run.
New: backend/src/modules/telegram/{events,send}.ts and send.test.ts
Changed: backend/src/modules/telegram/{api,client,index}.ts and their tests, backend/src/modules/conversations/service.ts, backend/src/modules/ai/pipeline/handler.ts, backend/src/modules/ai/runtime/customer-finish.ts (one added branch each: channel telegram), backend/src/worker.ts, backend/src/telegram.guard.test.ts, docs/14-telegram.md, PROJECT-BRIEF.md, this file.
Check in the first real run: the existing tests of the three edited files still pass.
