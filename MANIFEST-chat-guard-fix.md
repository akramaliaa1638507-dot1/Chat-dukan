# MANIFEST chat-guard-fix (do not commit this file)

Changed file (1):
- backend/src/modules/conversations/chat.guard.test.ts

Checked: all 14 text-only guard tests run here with a small stand-in for vitest: all pass.
Not run: tests that need packages (pg, jose, pino, supertest, zod) or a database. Not typechecked.
