# CHANGES-phase-19B.md

Phase 19B is the shared client layer and the WEB screens for the inbox and customers. The mobile screens are phase 19C (split agreed with the owner). Nothing was built, installed or run (owner testing policy); a compiler pass without dependencies found no syntax errors in the new files (React, Next, Zod and the test framework were not available, so everything that depends on their types was NOT checked).

## What was added
1. `shared/src/api/client.ts`: `delete` method (204 answer reaches the schema as `null`). No other implementation of `ApiClient` exists in the repo.
2. `shared/src/api/endpoints.ts`: 13 functions for customers and conversations (paths, verbs, query keys only when set, URL encoded ids).
3. Hooks `use-customers.ts`, `use-conversations.ts` (exported from `hooks/index.ts`): see docs/02 section 38. Inbox, open conversation and newest thread page refresh every 15 seconds.
4. `shared/src/inbox/form.ts`: reply, customer create and update, address drafts, titles, `canAssignOthers`.
5. Strings: blocks `conversations` and `customers` in English and Urdu, eight new error codes in `errors`.
6. Nav: `conversations` and `customers` are `available` with `platforms: ["web"]` (the nav guard test requires a mobile case for every available mobile entry, so 19C flips them back to both). `nav.test.ts` updated.
7. Web: `frontend/app/conversations-panel.tsx` (list with search, status, unread and not-taken filters; thread with older messages one page at a time; reply with idempotency key; status, AI mode, take or give back; marks read on open), `frontend/app/customers-panel.tsx` (list and search, add, edit, erased-customer notice, channels, links to conversations, addresses: add, make main, delete), pages `dashboard/conversations/page.tsx` and `dashboard/customers/page.tsx`.
8. Tests written: `inbox/form.test.ts`, `inbox/endpoints.test.ts`, `inbox/screens.guard.test.ts`, DELETE cases in `api/client.test.ts`.
9. Docs: docs/02 section 38, docs/06 row 19B, brief (row 19B done, row 19C, items 169 to 174, log). The 19A report moved to docs/history.

## Exceptions (written reason)
1. No mobile screens: they are 19C.
2. The assignment control cannot name "you" and cannot pick another member: `ShopMembership` has no membership id and no team list exists (brief item 170).
3. No attachments shown beyond kind and transcript (no bucket, item 154), no push (polling, item 169), no search of messages.

## Owner decisions needed
Item 170: allow `/v1/me/shops` to return the member's own membership id (small backend change) so the screen can say "you". Item 169: choose push (Realtime or server sent events) before many shops use the inbox.

## Check first when you run it
1. `pnpm install`, then `pnpm typecheck`: start with `conversations-panel.tsx` and `customers-panel.tsx` (React and i18n types) and the new hooks (React Query generics in `useCustomerMutation` and `useConversationMutation`).
2. Open `/dashboard/conversations` and `/dashboard/customers` in English and Urdu: thread with more than 30 messages, a reply double tap, the links between the two screens (hash), a customer erased through Privacy (shows the notice, no form).
3. `screens.guard.test.ts` reads source text with regular expressions; if it fails, read the message before changing the screens.
