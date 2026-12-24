# Phase 110 (old name 38, part 1): refund and return rules

Date: 2026-12-10. Owner wrote: "Check project brief and start next phase 110".

Old phase 38 (refunds and returns with merchant approval) did not fit one reply, so it is split in four (rule 2). Later numbers moved forward by 3.

| Phase | What | Status |
|---|---|---|
| 110 | Pure rules: refund and return state machines, amount rules, return window | DONE in code, not run with vitest |
| 111 | Tables, triggers, privacy handling (migration 47) | Pending |
| 112 | Service | Pending |
| 113 | Routes | Pending |

## 1. What was built

- `shared/src/refunds/states.ts`: 6 refund statuses, 8 moves, modes `manual` and `gateway`, `checkRefundTransition`, `checkRefundAmount`, reason codes, `refundModeFor`, AI daily limit proposal (10).
- `shared/src/returns/states.ts`: 5 return statuses, 6 moves, outcome codes, `checkReturnTransition`, `returnWindowOpen`.
- `shared/src/index.ts`: exports of both.
- `docs/02` section 75 (the two move tables), a pointer fix in section 9, `docs/01` one line, `docs/06` row 110.
- Tests: `refunds/states.test.ts`, `refunds/states.contract.test.ts`, `returns/states.test.ts`.
- `PROJECT-BRIEF.md`: item 431, plan numbers moved forward by 3.

Main rules: only a merchant approves or rejects; the AI may only open a request; ChatDukan never moves money (a manual refund is recorded by the merchant); refunds never add up to more than the payment; a finished refund is final.

## 2. What was tested

Plain stand-in for vitest (not the real vitest): the new tests and the earlier payment rule tests, 76 of 76 passed. Strict typecheck of the new files and tests: no error.

## 3. What was NOT tested

Real vitest, lint, knip, the full build of `shared`. No database, no migration (none written in this phase).

## 4. Problems still open

- Please read the two move tables in docs/02 section 75 (I derived them).
- The return window setting does not exist yet. Default 7 days, with returns on? (brief item 431, question 1)
- May the merchant who opened a refund also approve it? Now yes.
- The payment trigger still refuses refund moves until migration 47 (phase 111).
- AI limit of 10 requests per day is a proposal, not confirmed.
