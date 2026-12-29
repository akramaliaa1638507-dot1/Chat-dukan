# Phase 264: switch for AI replies to customers

No migration.

## 1. Built
- Nothing created the `customer_chat` agent of a shop (brief item 300), so every customer got the fixed text.
- New: `GET` and `PUT /v1/shops/:shopId/ai/customer-chat` (`ai.manage`, audited), a web card and a phone card on the assistant screen, English and Urdu texts.
- Fixed: text, voice and picture replies now use the agent only when it is `active`. Before, a paused or disabled agent would still have answered.

## 2. Tested
Offline `tsc` with stand-in libraries: no new message in web or phone; in backend only the missing `express` package for the new route.

## 3. NOT tested
The new test (vitest missing), real routes, SQL, isolation tests, lint, build, a device, CI.

## 4. Open problems
1. The switch alone does not make AI replies work. Still needed by hand: AI model and route rows, the approved `customer_reply` and extraction prompts, provider key (items 258, 262, 300). The screen does not show whether these are missing.
2. A `customer_chat` row made by hand with a status other than `active` now stops replies.
3. No budget is set by turning it on; check the limits screen before a real shop uses it.
