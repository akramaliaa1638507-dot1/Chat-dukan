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
- `10-backup-and-restore.md`: backup layers, what a backup does not contain, the daily routine and the restore drill (phase 154). Written, not run. `runbooks/drill-log.md` records the drills (none yet).
- `runbooks/`: the 14 runbooks, the incident response page and the drill log (phase 155). Start at `runbooks/README.md`. Written from the code, none tried.
- `11-pakistan-launch-checklist.md`: what must be true before the first real merchant (phase 156): the real run, production settings, company and legal questions, Meta and WhatsApp, money, people, soft launch, open owner decisions. Every box is empty.
- `12-store-publishing.md`: Play Store and App Store readiness (phase 157): what the phone app is, the blockers (placeholder ids, no icons, NO account deletion), accounts, build and release with EAS, a draft of the privacy answers, review notes, gates. Check by hand with `node scripts/store/preflight.mjs`.
- `store/`: the store listing pack (phase 158): draft texts in English and Urdu (`store/listing.json`), screenshot shot list and asset sizes (`store/README.md`). Check with `node scripts/store/check-listing.mjs` (add `--final` before a submission). Drafts: a person must approve every line.
- `13-account-deletion.md`: the account deletion decisions (14 day wait, sole owners choose, 7 year records without a name, staff excluded), what was found (eight keys that block deleting a person), and phases 159 to 161. Phase 159 (database) is written, not run; 160 and 161 are not built.
