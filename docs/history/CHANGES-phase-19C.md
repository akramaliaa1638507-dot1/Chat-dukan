# CHANGES-phase-19C.md

Phase 19C is the inbox and customer screens on MOBILE. It uses the hooks and helpers of 19B unchanged. Nothing was built, installed or run: the sandbox has no network and no React Native, Zod or test runner. Only a syntax parse of the new files and a text check of the guard rules (translation keys, right-to-left rules) were done, with plain Node.

## 1. What was built
1. `mobile/src/components/conversations-panel.tsx`: list with search, status, unread and not-taken filters; thread with older messages one page at a time; reply with one idempotency key per press; status, AI mode, take or give back; marks read on open; link to the customer.
2. `mobile/src/components/customers-panel.tsx`: list and search, add, edit, erased-customer notice, channels, links to conversations, addresses (add, make main, delete).
3. `mobile/src/components/ui.tsx`: button, option row (replaces dropdowns), checkbox, error text.
4. `mobile-shell.tsx`: a case for each place; links between the two screens through shell state (cleared when a place is tapped); bottom bar wraps into rows when more than 5 places show (an owner now sees 7); `keyboardShouldPersistTaps="handled"` so Send works with the keyboard open.
5. `shared/src/navigation/nav.ts`: `conversations` and `customers` list web and mobile again (brief item 171). `nav.test.ts` updated.
6. `shared/src/inbox/mobile-screens.guard.test.ts`: text checks (plain text only, permissions, idempotency key, nothing stored on the phone, no delete, no virtual list inside the ScrollView, every string key in English and Urdu).
7. No new strings: every key already existed from 19B. No Urdu text was written.
8. Docs: brief (row 19C done, new row CI, section 3.15 owner revision 5, working rules, items 175 to 180, log), docs/02 section 38, docs/06. The 19B report moved to docs/history.

## 2. What was tested
Syntax parse of all new and changed files (no errors). The right-to-left guard patterns, the permission, key-order and forbidden-API patterns of the new guard test, and every translation key used by the two panels (English and Urdu) were checked with plain Node scripts. The guard test file itself was NOT run with vitest.

## 3. What was NOT tested
Typecheck of anything that needs React, React Native, NativeWind, React Query or i18n types (all of the new files). The guard tests under vitest. Any rendering, any device, Urdu direction, the 7-place bar, a thread with more than 30 messages, a double tap on Send, the keyboard behaviour, the older forms after the `keyboardShouldPersistTaps` change.

## 4. Problems still open
1. Brief items 169, 170, 172: polling not push, no "you" in assignment, no attachments or message search.
2. Item 177: the mobile `test` script is an `echo` that always passes. The CI step replaces it.
3. Item 168: three consecutive phases (18, 19A, 19B, now 19C) hold unrun code.
4. Everything in docs/06 row 19C.

Next: the test and CI infrastructure delivery (brief 3.15), then phase 20.
