# Phase 130 (old name 39B, part 1): the refund request tool of the assistant (migration 53)

Date: 2026-12-15. Owner dictated that he cannot send anything to CI now (not on GitHub) and asked to start the next phase quickly. The plan after old 39A is old 39B (bounded actions and approval actions, docs/05). It is large, so it is split: 130 the refund request tool (this), 131 let a shop use it (level 2 and limits in the set-up route and screens, catalog entry), then the other bounded tools (internal note, flag or pause AI on a conversation, inventory count correction within a limit, follow-up task) and the approval actions. Every later number moved forward again.

## 1. What was built

- Tool `refund.request_create` (`modules/ai/tools/refund-requests.ts`): bounded write, needs `refunds.approve`, limit `max_amount_minor`. The model gives only a recommendation id; the amount, reason and payment come from the stored recommendation. It opens a refund REQUEST in the AI's name through the refund service, with the key `refund_req:<payment id>`. No money moves, nothing is sent, a person still approves.
- Refund service: `openIn(q, ...)` split out of `open` so the tool can write through the one transaction of its call (`open` calls it; behavior unchanged).
- Migration 53 `20261216120000_refund_one_open_ai_request.sql`: one open AI request per payment (partial unique index). SQL test `refund_ai_request_unique.sql`, in `run-all.sh`.
- Worker registers the tool. The catalog test now says: every registered read or draft tool is grantable, the one bounded write tool is not yet.
- Tests: `refund-requests.test.ts` (14), `refund-requests.guard.test.ts` (8). Docs: docs/02 section 89, docs/06 row 130, brief item 451.
- Fixed in three SQL tests (found while writing this one): a refund seeded for a merchant needs `requested_by`, and a decided one needs `decided_by` (table checks); the phase 123 and 124 tests would have failed on their seeds.

## 2. What was tested

Plain stand-in (zod 4, not vitest): 149 backend tests of the tools, the refund service, the registry, the catalog and the guards that read the worker pass (the new tool tests included); the new guard test passes (8).

## 3. What was NOT tested

Migration 53 and all SQL tests never ran (no database). Real vitest, lint, knip. The tool was not run through the real executor with a real grant (a shop cannot grant it yet). The `openIn` split was checked only by the existing refund service tests, which still pass.

## 4. Problems still open

- Dormant until phase 131: no level 2 and no limit can be set; the tool is not in the catalog.
- After a request is rejected, the key still returns that old request to the assistant (it cannot ask again for the same payment); a person can open another.
- The tool does not mark the recommendation as converted (only a person may); the recommendation stays open next to the AI's request until a person dismisses it.
- The tool uses the refund service's fixed daily cap for AI requests; a per-shop number is not set anywhere yet.
- The rest of old 39B: other bounded tools (they need tables for tasks and notes), approval actions.
- You cannot run CI now; migrations 39 to 53 stay untested. Do it before relying on any of this.

Phase 130 complete. Write next for phase 131 (let a shop use the refund request tool: level 2, the limit, the catalog, web and phone set-up).
