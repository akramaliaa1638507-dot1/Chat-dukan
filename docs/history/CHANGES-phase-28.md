# Phase 28: reply generation, safe fallbacks, the reply pipeline (steps 28A, 28B-1, 28B-2, 28B-3a and 28B-3b done; 28B-3c deferred, phase closed)

Written without a runner, CI or database. Nothing was built or run, except the pure tests in plain node. No migration, no route, no screen in 28A. From 28B-2 the pipeline is wired to the inbound message flow (nothing was ever run).

## Steps

| Step | What | Status |
|------|------|--------|
| 28A | Reply generation: mode and facts from stages 3 and 4, answer format `reply_v1`, defanged facts block, number and payment check, fixed safe texts in three languages, `generateReply`, evaluation set `customer_reply_v1`, tests | COMPLETE in code, not run |
| 28B-1 | The pipeline function `runReplyTurn` (order messages through stages 2, 3, 4 and 7; other intents are hand-overs), not wired | COMPLETE in code, not run |
| 28B-2 | Wiring: event from the inbound hook, worker job, stored AI reply, WhatsApp send event, hand-over by `ai_mode`, address from the customer record | COMPLETE in code, not run |
| 28B-3a | Replies for a greeting, product, price and stock questions, delivery and payment questions (`matching.lookup`, modes `greeting`, `item_info`, `shop_info`), evaluation cases, tests | COMPLETE in code, not run |
| 28B-3b | A notification that names a hand-over (new kind `handover`, one migration, alert words, cooldown per kind) | COMPLETE in code, not run |
| 28B-3c | Merchant draft feedback log (rev 4, needs a migration) | DEFERRED by the owner until AI drafts exist (brief item 310) |

## Step 28A

### 1. What 28A built
- `backend/src/modules/ai/reply/`:
  - `facts.ts`: `buildReplyFacts` picks the mode from the results of matching and validation: `clarify` (questions as facts, at most 5), `confirm_summary` (lines, subtotal, payment methods; not a confirmation) or `handover` (no delivery method, no way to pay, no context, nothing to say). `amountText` and `toPromptFacts` write the facts for the model: money as plain decimal text, no ids.
  - `schema.ts`: answer format `reply_v1` (one field `text`, 1 to 1000 characters, strict).
  - `prompt-input.ts`: `buildReplyUser`, one JSON block with angle brackets replaced in every text; the customer's whole message is not sent.
  - `verify.ts`: `verifyReplyText` refuses empty, too long, control characters, angle brackets, links, any number the facts do not hold (Urdu and Persian digits, grouping and trailing zeros read as the same number) and any payment name the facts do not hold.
  - `fallback.ts`: the fixed safe text in English, Roman Urdu and Urdu script, and the choice of language from the extraction.
  - `generate.ts`: `generateReply` through `callPrompt` only (task and route `customer_reply`); never throws; a fixed text always has `needsMerchant` true and a reason code.
  - `eval-set.ts`: evaluation set `customer_reply_v1` (9 synthetic cases), registered in `prompts/eval-sets.ts` so a prompt of this task can be sent to evaluation.
  - Four test files (37 tests): `facts`, `verify`, `generate`, `reply.guard`.
- Docs: `docs/02` section 53 (with a suggested first prompt text), `docs/06` row, brief items 290 to 293.
- The report of phase 27 moved to `docs/history/CHANGES-phase-27.md`.

### 2. What was checked
- Syntax of every new and changed file.
- The 37 tests of 28A and the 6 of the existing `understanding.guard.test.ts` ran in plain node with a small stand-in for vitest, zod and `@chatdukan/shared`: all passed.
- The new files were type-checked with tsc against stub types: no error inside `modules/ai/reply/` except two caused by the stub for zod.

### 3. What was NOT checked
- The real vitest run, typecheck with the real zod types, lint, build.
- The evaluation set against a real model: the case words may be too strict.
- The number check against real Roman Urdu and Urdu script replies.

### 4. Problems still open
- Nothing from the scope of 28A is missing.
- Owner tasks: add the `ai_routes` row `customer_reply`; write the first shared prompt of the task `customer_reply` (suggested text in docs/02 section 53 item 8) and send it to evaluation. Until then every reply is the fixed text (`no_prompt`).
- Owner to confirm the defaults of brief item 291, above all: summary without delivery charge, at most 5 questions, `mixed` answered in Roman Urdu.
- Scope of 28B: brief items 290 and 294.
- Paused by the owner: 33-2 and 33-3 (item 280).

## Step 28B-1

### 1. What 28B-1 built
- `backend/src/modules/ai/pipeline/turn.ts`: `runReplyTurn(deps, { ctx, text, address? })`. Runs `extractIntent`; for an `order` the matching service, the order context service (with the address known so far), `buildReplyFacts` and `generateReply`. A complaint or a request for a person is a hand-over; every other intent (including the customer's yes) is a hand-over for now. Never throws. Sends, saves and flags nothing. Result: `{ intent, extractionStatus, mode, reply }`; when `reply.needsMerchant` is true the caller flags the conversation.
- `reply/facts.ts`: new question `items_missing` (the order names nothing we can look up) and more hand-over reasons.
- Tests: `pipeline/turn.test.ts`, `pipeline/pipeline.guard.test.ts`, and the facts test extended.
- Docs: `docs/02` section 54, `docs/06` row, brief items 294 to 297.

### 2. What was checked
- Syntax of every new and changed file.
- 63 tests (pipeline, reply, and the existing extraction guard) ran in plain node with a small stand-in for vitest, zod and `@chatdukan/shared`: all passed.
- tsc against stub types: no error in `modules/ai/pipeline/` or `modules/ai/reply/` that the stub did not cause.

### 3. What was NOT checked
- The real vitest run, typecheck with the real zod types, lint, build. No database and no real model was used.

### 4. Problems still open
- Nothing from the scope of 28B-1 is missing.
- Nothing calls `runReplyTurn` until 28B-2 (wiring, sending, flagging) and 28B-3 (other intents, feedback log).
- The glossary loader has no real implementation yet; the address comes from the caller; the customer's yes needs stage 6 (later phase).
- Owner tasks before any real reply: the `ai_routes` rows `intent_extraction` and `customer_reply`, and the first shared prompts (brief item 292).
- Paused by the owner: 33-2 and 33-3 (item 280).

## Step 28B-2

### 1. What 28B-2 built
- `backend/src/modules/ai/pipeline/events.ts`, `hook.ts`, `handler.ts`:
  - `aiTurnOnStoredMessage` writes the outbox event `ai.customer_turn` (ids only, one per message, thread key of the conversation) in the transaction of the stored customer message, only when the AI may answer; `composeAfterStore` runs it together with the notification hook.
  - `createCustomerTurnHandler` (worker job, `ai: true`, 3 attempts): reads the message, conversation, existing reply, agent row and saved address; runs `runReplyTurn` with no transaction open; then, in one transaction, stores the reply (sender `ai`, queued, key derived from the message id, so a retry stores one) and writes the WhatsApp send event. A fixed text sets the conversation to `ai_mode` `human`. A person who took over meanwhile wins (the reply is dropped).
- `conversations/inbound.ts`: the hook event now carries `aiAllowed` (the conversation is read before the hook). `worker.ts` and `server.ts`: hooks composed; the job is registered in the worker. `notifications.guard.test.ts`: one expected string changed.
- Tests: `pipeline/hook.test.ts`, `pipeline/handler.test.ts`, `pipeline.guard.test.ts` extended.
- Docs: `docs/02` section 55, `docs/06` row, brief items 298 to 301.

### 2. What was checked
- Syntax of every new and changed file.
- 78 tests (pipeline, reply) plus the extraction guard ran in plain node with a small stand-in for vitest, zod and `@chatdukan/shared`: all passed.
- tsc against stub types: no error in `modules/ai/pipeline/` except the missing node types of the stub.

### 3. What was NOT checked
- The real vitest run, including the OLD `inbound.test.ts` and `notifications.guard.test.ts` (they need the real shared package), typecheck with real types, lint, build.
- Every database statement, the grants of `app_worker`, the real queue, the emergency AI switch. No real model was used.

### 4. Problems still open
- Nothing from the scope of 28B-2 is missing.
- IMPORTANT: nothing creates the `customer_chat` agent row of a shop. Until one exists (by hand for a test shop, or by a later phase), every reply is the fixed text and the conversation is handed to a person (brief item 300).
- Until 28B-3 every message that is not an order is a hand-over, so the AI goes quiet in a conversation after the first greeting or question.
- Owner tasks before any real reply: the routes `intent_extraction` and `customer_reply`, the first shared prompts, a budget row (brief item 292).
- Assumed, not checked: the web chat widget shows a stored `ai` message (item 298 c).
- Paused by the owner: 33-2 and 33-3 (item 280).

## Step 28B-3a

### 1. What 28B-3a built
- `backend/src/modules/ai/matching/lookup.ts` (pure `lookupItems`) and `lookup` on the matching service: the same matcher as an order, no quantity, price of ONE unit and a stock STATE (`in_stock`, `out_of_stock`, `unknown`), never the stock number.
- `reply/facts.ts`: new modes `greeting`, `item_info` (focus product, price or stock; at most 5 entries) and `shop_info` (topic delivery or payment; `city_needed`, `not_covered`, `covered`; payments only when covered); builders `buildItemInfoFacts` and `buildShopInfoFacts`; their prompt views; new hand-over reasons `order_status_unavailable` and `no_lookup`.
- `pipeline/turn.ts`: the question intents answer instead of handing over; `order_status`, complaint, human request, confirmation, cancellation, other and unclear are still hand-overs; `matching.lookup` is optional in `TurnDeps`.
- `reply/eval-set.ts`: 9 new synthetic cases (18 in all).
- A greeting or an answered question keeps `ai_mode` `on`; only a fixed text hands the conversation over.
- Docs: `docs/02` section 56, `docs/06` row, brief items 302 to 305.

### 2. What was checked
- Syntax and the types of the changed files against stubs: no error in the changed files except those caused by the stubs (zod and shared are `any`).
- 152 tests in plain node with a small stand-in for vitest, zod and `@chatdukan/shared`: the pipeline (`turn`, `handler`, `hook`, `pipeline.guard`), the reply (`facts`, `verify`, `generate`), matching (`lookup`, `resolve`, `matcher`, `quote`, `score`, `matching.guard`) and validation (`check`, `delivery`, `validation.guard`): all passed.
- Changed existing tests: the list of intents handed over in `turn.test.ts`; `handler.test.ts` (the fixed-text case now uses `confirmation`, one new case for a greeting); one guard title and one new guard in `pipeline.guard.test.ts`.

### 3. What was NOT checked
- The real vitest run, typecheck with the real zod types, lint, build, `reply/reply.guard.test.ts` (needs the real zod; not changed, but it reads the evaluation set).
- The new evaluation cases against a real model; the prompt text for the new modes (brief item 305) does not exist yet.
- The SQL of `matching.lookup` is the same as `resolve` (one agent transaction, same repo calls), not run.

### 4. Problems still open
- Owner task: update the shared prompt `customer_reply` for the three new modes (suggested rules in docs/02 section 56 item 7) and evaluate it again; with the old prompt the texts for the new modes may be poor (our check still refuses wrong numbers and payment claims).
- Owner to confirm the defaults of brief item 303, above all: the customer is told a stock state and never a number; a question about an order stays a hand-over until an order table exists.
- Still pending: 28B-3c (feedback log), now deferred (brief item 310).
- Still open from 28B-2: no code creates the `customer_chat` agent row (item 300); the customer's yes (stage 6).
- Paused by the owner: 33-2 and 33-3 (item 280).

## Step 28B-3b

### 1. What 28B-3b built
- Migration `supabase/migrations/20261121150000_notification_handover_kind.sql`: the kind `handover` is allowed on `public.notifications`. Nothing else changes in the database.
- `shared`: `NOTIFICATION_KINDS` gets `handover`; English and Urdu strings `notifications.kind.handover` (the web and phone panels show it with no code change).
- `modules/notifications/handler.ts`: `writeHandoverNotification` (notification row plus the `notification.deliver` event, one key per customer message).
- `modules/ai/pipeline/handler.ts`: a hand-over writes that notification in the same transaction as the fixed reply and `ai_mode` `human`; `CustomerTurnDeps` has a new `notifications` dependency, wired in `worker.ts`.
- `modules/notifications/deliver.ts`: email and push for `handover` too, with its own words (`HANDOVER_ALERT`); `delivery-repo.ts`: the quiet time is per notification kind, so the message alert does not hold back the hand-over alert.
- `supabase/tests/notifications.sql`: one more insert for the new kind. Docs: `docs/02` section 57, `docs/06` row, brief items 306 to 309.

### 2. What was checked
- 208 tests in plain node with a stand-in for vitest, zod, pino and `@chatdukan/shared` (pipeline, reply, matching, validation and notification test files): all passed. Changed: `pipeline/handler.test.ts` (six new cases), `notifications/handler.test.ts` (three), `notifications/deliver.test.ts` (three, and the quiet time now keyed by kind), `pipeline/pipeline.guard.test.ts`.
- A guard of phase 23-1 failed in the stand-in run for a reason that is older than this step: `notifications.guard.test.ts` ("the handler reads no message text") matched the `::text` cast in `repo.ts`. The regex now skips a cast (`(?<!:)`). Phase 23-1 was never run on the real runner, so this guard may have been failing there already.

### 3. What was NOT checked
- The migration and the changed SQL (`sentRecently` with a join) against a real database; `supabase/tests/notifications.sql`.
- The real vitest run, typecheck with real types, lint, build.
- The real push and email texts on a phone and in a mailbox.

### 4. Problems still open
- Owner to decide (brief item 308): a customer message that ends in a hand-over adds two unread items; the hand-over alerts cannot be switched off apart from message alerts.
- 28B-3c (the merchant draft feedback log) is deferred by the owner (brief item 310): no AI draft exists for a merchant to accept, edit or reject. Phase 28 stops here.
- Everything open from step 28B-3a still holds (the prompt for the new modes, the defaults of item 303, the `customer_chat` agent row).
