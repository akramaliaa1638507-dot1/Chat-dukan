# CHANGES-phase-22A.md (WhatsApp, receive side)

Nothing was built, installed or run: the sandbox has no network, no database, no Meta app. Only a syntax parse of all 422+ TypeScript files (no errors) was done. The unit tests were not run.

## Why 22A and 22B
Phase 22 was too big for one delivery. 22A: receiving. 22B: sending, templates, Embedded Signup, media, connection screens.

## 1. What was built
1. `backend/src/modules/whatsapp/`: `provider.ts` (provider for the webhook framework: app secret, signature header, GET handshake), `payload.ts` (reads Meta's body), `handler.ts` (stores each message through the one inbound door), `index.ts`, tests `payload.test.ts`, `provider.test.ts`, `handler.test.ts`, `whatsapp.guard.test.ts`, `fixtures.ts`.
2. `server.ts` registers the provider; `worker.ts` builds the inbound service and a handler registry with `whatsapp`.
3. `config.ts` and `.env.example`: `WHATSAPP_VERIFY_TOKEN`; the app secret is `WEBHOOK_SECRET_WHATSAPP`.
4. `shared/src/whatsapp/window.ts` and test: the 24 hour window arithmetic.
5. Docs: brief (rows 22A and 22B, items 202 to 207, log), docs/02 section 41. The CI update report moved to docs/history.

## 2. What was tested
Syntax only (plain parse of every TypeScript file).

## 3. What was NOT tested
Everything else: typecheck, all new vitest files, a real call from Meta, the GET handshake, the worker, the database. Meta's facts come from public guides, not from Meta's own documentation (item 203).

## 4. Problems still open
Brief items 202 to 207. Important: no shop can connect a number before 22B, so real events are stored unresolved until then (item 207 gives a hand-made test row); media is not downloaded; nothing is sent.

Next: phase 22B.
