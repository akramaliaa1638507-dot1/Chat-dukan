# docs

Design documents (written in phase 1, text only, drafts until the owner approves):

1. 01-database-design.md: conventions, tables, tenant keys, RLS summary, retention.
2. 02-api-and-event-contracts.md: API rules, webhooks, adapters, outbox, idempotency, state machines, sync and billing contracts.
3. 03-security-and-operations-plan.md: authentication, authorization, RLS strategy, secrets, privacy, observability, backup and recovery, performance, testing.
4. 04-mvp-scope-and-implementation-plan.md: Pakistan MVP scope, acceptance criteria, sequence, risks, DDL and Express plan, readiness.
5. 05-ai-and-autonomous-systems.md: professional AI infrastructure, Merchant AI, Company AI, scopes, isolation, tools, approvals, budgets, kill switches, self-improvement (added after phase 4B, draft).

Later: runbooks (phase 56).
- `06-final-stabilization-checklist.md`: what must be verified at the end (kept current with every phase).
- `07-ci-guide.md`: how to run CI from a phone, how to read it, what each job checks, what is not covered yet (owner decision, revision 5).
- `08-security-review.md`: the security review of phase 153 (what was scanned and read, what was found, what is still open before launch). Written, not run.
- `09-agent-red-team-checklist.md`: the attacks to try by hand against the AI agents, with what each must do (phase 153). Every case is still marked not run.
