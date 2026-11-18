# CHANGES-phase-22C.md (WhatsApp, sending)

Nothing was built, installed or run: no network, no database, no Meta app. Only a plain syntax parse of every TypeScript file was done. No vitest file, no typecheck, no SQL.

## 1. What was built
1. Migration 21 `supabase/migrations/20261118120000_whatsapp_send.sql`: the worker may set `messages.external_message_id` once, on an outgoing message (guard trigger + column grant, nobody else); an index to find a message by that id. SQL check `supabase/tests/whatsapp_send.sql` (in `run-all.sh`).
2. `GraphClient.sendText` (`POST /{phone_number_id}/messages`); too many requests (429) now counts as "try again".
3. `modules/whatsapp/`: `events.ts` (event name), `send-repo.ts` (read, mark sent, mark failed, apply a status report; forward only), `send.ts` (the outbox handler: text only, 24 hour window, account and token checks, one Meta call, final failure or retry), tests.
4. `conversations/service.ts`: a reply in a WhatsApp conversation writes the event in the same transaction (optional `outbox` dependency). `chat.guard.test.ts` changed on purpose: exactly one enqueue, the send event.
5. `handler.ts` now also applies status reports (sent, delivered, read, failed). `payload.ts` reads them.
6. `server.ts` gives the reply service an outbox; `worker.ts` registers the sender only when the Meta app settings and the secrets keys exist (`metaFromConfig`, shared with the API). Otherwise replies wait, nothing is lost.
7. Docs: brief (rows 22C and 22D, items 212 to 215, log), docs/02 section 43, docs/06. The 22B report moved to docs/history.

## 2. What was tested
Syntax only.

## 3. What was NOT tested
Everything else. Meta's facts come from public guides (item 215).

## 4. Open
Brief items 212 to 215. Important: a crash between Meta's answer and our write can send a text twice (213); a very early delivery report can be lost (214); screens show `failed` but not the reason (215).

Next: phase 22D (templates and media download).
