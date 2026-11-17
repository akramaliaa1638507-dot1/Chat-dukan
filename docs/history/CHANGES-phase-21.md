# CHANGES-phase-21.md (website live chat widget)

Nothing was built, installed or run: the sandbox has no network, no database and no browser. Done with plain Node only: syntax parse of every new and changed file, right-to-left and translation key checks, and the logic of the guard tests (via a small stand-in for vitest: CI guard 13, realtime guard 14, backend web chat guard 16, web guard 18 checks pass). The unit and route tests were not run.

## Design (owner may overrule)
A merchant pastes one line on their website. It adds a chat button and an iframe to the ChatDukan address. The visitor has no account: the server issues a signed visitor token (HMAC, bound to one shop, no database row until the first message). Messages enter through the shared `recordInbound` door as channel `web_chat`, so the merchant sees them in the inbox (live, phase 20). Replies are read by the chat window by polling every 4 seconds. Why an iframe: the merchant's page and the chat cannot read each other, and the API needs no CORS opening for third-party sites.

## 1. What was built
1. Migration 19: `shops.web_chat_enabled`, `private.set_web_chat_enabled`, `private.public_web_chat_shop` (no new table). `supabase/tests/web_chat.sql` in `run-all.sh`.
2. Backend: `modules/web-chat` (token, repo, service), routes `public-web-chat.ts` and `web-chat.ts`, limits `publicWebChat`, `publicWebChatSend`, `webChatShop`, config and log redaction for `WEB_CHAT_TOKEN_SECRET`, registry scope `public_chat` and mounts, `server.ts` now composes the inbound service with one shared limiter store.
3. Shared: schemas, endpoints, hooks `useWebChat` and `useSetWebChat`, nav key `web_chat`, English and Urdu strings (Urdu not reviewed by a native speaker), error code `invalid_session`.
4. Web: `public/widget.js`, chat window `/widget/<slug>`, `providers.tsx` skips the sign-in machinery for it, `next.config` frame rules, dashboard screen `/dashboard/web-chat`.
5. Tests: backend `token.test.ts`, `service.test.ts`, `routes/public-web-chat.test.ts`, `web-chat.guard.test.ts`; shared `web-chat/web-chat.guard.test.ts`; `nav.test.ts` and `realtime.guard.test.ts` updated; the merchant route joins the isolation HTTP matrix.
6. Docs: brief (row 21, items 193 to 200, log), docs/01, docs/02 section 40, docs/06 row 21, `.env.example`. The phase 20 report moved to docs/history.

## 2. What was tested
Syntax of everything, key parity English and Urdu, right-to-left rules, and the guard logic listed above, all with plain Node.

## 3. What was NOT tested
Migration 19 and `web_chat.sql` on a database, every vitest file, typecheck of anything React or Express, the `next.config` header rule, the chat window in a real iframe on another address, storage blocked inside the frame, Urdu layout, the polling and session renewal.

## 4. Problems still open
Brief items 194 to 200. The important ones: set `WEB_CHAT_TOKEN_SECRET` in production (195); spam can still fill an inbox, add a CAPTCHA and a per visitor block before launch (199); a visitor token cannot be revoked one by one (198); starting rate limits are guesses and the counters are per process (193); first run will probably need fix patches (194).

Next: phase 22.
