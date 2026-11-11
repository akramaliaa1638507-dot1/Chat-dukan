# CHANGES: AI architecture update, revision 2 (after phase 4B, not a numbered phase)

Documentation and planning only. No application code, SQL, tests, dependencies or configuration were changed. Phase 5 has NOT been started and waits for owner approval. The first update's report (`CHANGES-ai-architecture-update.md`) is kept unchanged as history.

## 1. What changed

### Refinement 1: Merchant AI, revenue, payments and refunds
- AI may analyze its own shop's sales, revenue and payment data (docs/05 sections 8.3, 8.5). Revenue is shown as labeled backend-computed figures (accepted, delivered, confirmed payments, COD not yet settled, refunded), never one invented number. Payment proof content is excluded from assistant context by default.
- AI may prepare a refund recommendation (draft, level 1, phase 39A) and, only at level 2, create a refund REQUEST (status `requested`, `requested_by_type='ai'`, inside limits, phase 39B). It moves no money and does not touch payment status.
- Approval stays a human action (`refunds.approve`; `ai.approve` is not enough). Execution stays backend only: outbox, worker, payment adapter, idempotency key, outside any transaction. A database check and trigger are specified so an `ai` actor cannot approve or execute a refund. Payment confirmation and review stay human (`payments.review`).
- Section 5.1 (forbidden for agents) was reworded to say exactly this. Nothing was weakened: approving, rejecting, executing or changing a refund, calling a provider refund function, and changing payment status or verification level remain forbidden.
- Files: docs/05 (5.1, 8.2, 8.3, 8.5, 16, 18, 19, 21, 22), docs/01 (17.1 `ai_recommendations`, 17.2 refunds rules), docs/02 (22 items 11 to 13), docs/03 (16 item 8), docs/04 (criterion 17), brief (3.13, phase rows 38, 39A, 39B).

### Refinement 2: Company AI early read-only
- New phase 33D: early read-only reports on AI usage, AI cost, AI provider health and platform performance (docs/05 section 9.7). Level 0 only, no drafting, no actions, no memory.
- Data is class A only (platform-operational). Docs/05 section 9.2 now says exactly what class A contains and that per-shop order counts, revenue, payment amounts, product data and message counts are NOT in it. Until the aggregation layer (53A) exists, no figure is grouped by country, plan tier or any attribute describing a small group of shops. Merchant raw data stays unreachable by the Company AI database role.
- Delivery: scheduled email to the owner and admin API. No web screen until the admin panel (decision D13 default: no interim page). Costs: only costs stored in our database; AI cost is an estimate (decision D14 default: no manual hosting cost entry).
- 53A text changed (creates the remaining views and the aggregate layer); 53B text changed (interactive chat and extended reporting on top of 33D). New table `platform_reports`.
- Files: docs/05 (1, 5, 9.2, 9.5, 9.7, 16, 19, 20, 21), docs/01 (17.1, 17.3), docs/02 (22 item 12), docs/03 (16 item 9), docs/04 (scope, criterion 18), brief.

### Refinement 3: review of phase 33A
- Finding: 33A, as written in the first update, was too large for a solo founder (eight deliverables, backend plus web plus mobile, three different failure domains). It is split into four independently testable phases (docs/05 section 7.4, with the test used, dependencies, proof per phase and launch proposal):
  - 33A Agent runtime core (backend only)
  - 33B Assistant threads, context providers, chat shell, then memory (memory can slip)
  - 33C Action proposals and approvals (listed after 39A because only 39B needs it)
  - 33D Company AI early reports (the new item from refinement 2)
- Roadmap effect: no existing phase removed or renumbered; the 64 planned phases keep their numbers. Total added phases are now 11 (8A, 33A, 33B, 33C, 33D, 39A, 39B, 53A, 53B, 53C, 53D); 18 existing phases carry text updates (38 is the new one). Launch proposal is now 8A, 33A, 33B, 33D, 39A; 33C and 39B after launch. Cut order if time is short: memory in 33B, then 39A, then 33D.
- Mobile exceptions (brief 3.10) with reasons are written for 33A and 33D (no screens).
- Decisions added: D12 (refund request as bounded write or proposal), D13, D14; D7 updated.

### Problems found while reviewing, and what was done
1. Dependency gap I introduced in the first update: customer-chat AI (phases 26 to 28) is built before the agent runtime (33A), but D1 puts it under the same governance. Resolution in text: it uses the gateway and the 8A registry skeleton until 33A, which then moves it onto the executor and tests it. Recorded as brief open item 36.
2. Phase 8A may also be too large. It was NOT changed or split because you asked for 33A only. Recorded in brief item 34 and docs/05 section 7.4; consider reviewing it before it is built.

## 2. Tests and checks actually executed
- Text checks (shell and Python): no em dashes in any changed document; the phase table in the brief lists phases 0 to 63 in order (4 as 4A and 4B) plus the 11 new rows; 18 "Updated" markers; decisions D1 to D14 all present; sections 7.4, 8.5 and 9.7 exist; stale references to "D1 to D11", "Eight new phases" and the old 33A scope were searched for and corrected (the one remaining mention of D1 to D11 is inside the first update's historical log entry, left as history).
- A diff of this ZIP against the previous cumulative ZIP: only PROJECT-BRIEF.md, docs/01 to docs/05 changed and this report was added.
- ZIP integrity test.

## 3. NOT tested or verified
- Nothing was installed, built, typechecked, linted or run. No SQL was written or run. No test suite was run (including the existing 4B tests).
- None of the new phases, tables, tools, checks, triggers or limits exists in code. The proposed numbers (10 open AI refund requests per day, aggregation thresholds) are placeholders.
- Not verified that the payment gateways chosen in phase 37 support refunds by API (manual recording is also required in phase 38).
- AI cost estimates need a price table that does not exist and prices that are unverified.
- Phase 4B and earlier blockers are unchanged: CI results for phases 2 to 4B not reported, migrations never applied to a database, mobile never opened on a phone.

## 4. Decisions waiting for you
D12 (AI refund requests as bounded write inside limits, or a proposal for each), D13 (interim web page for early Company AI reports, default no), D14 (manual hosting cost entry, default no), D7 (launch list now 8A, 33A, 33B, 33D, 39A), plus D1 to D11 still unanswered. Also: whether to review the size of 8A before it is built.
