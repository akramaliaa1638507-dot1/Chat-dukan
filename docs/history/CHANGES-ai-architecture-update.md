# CHANGES: AI architecture update (after phase 4B, not a numbered phase)

Documentation and planning only. No application code, SQL, tests, dependencies or configuration were changed. The next numbered phase is still 5.

## 1. What was built (files created or updated)

Created:
- `docs/05-ai-and-autonomous-systems.md`: full AI architecture (22 sections): the three capabilities, professional AI infrastructure and AI gateway, agent identity and scopes, autonomy levels and risk classes, forbidden actions, tool registry, agent runtime, action proposals and approvals, Merchant AI, Company AI (three data classes, aggregate thresholds), memory, audit, budgets and kill switches, controlled self-improvement, threats and controls, data model summary, why no extra frameworks, web/mobile/backend contracts, phase plan, owner decisions D1 to D11, required tests.
- `CHANGES-ai-architecture-update.md` (this file).

Updated:
- `PROJECT-BRIEF.md`: new section 3.13 (approved scope, proposed design), pointer in 3.4, repository structure list, assumption 15, phase table (8 new phases, 17 existing phases marked "Updated"), notes on launch scope and renumbering, open items 28 to 35, phase log entry, header.
- `docs/01-database-design.md`: new section 17 (new AI tables, extended tables, platform schemas and role, RLS additions, migration note).
- `docs/02-api-and-event-contracts.md`: new section 22 (gateway, tool, event, route, approval and error contracts).
- `docs/03-security-and-operations-plan.md`: new section 16 (agent security rules and additions to existing sections).
- `docs/04-mvp-scope-and-implementation-plan.md`: AI row in scope table, after-launch list, acceptance criteria 12 to 16, risks 11 to 13, migration `0012a_ai_governance`, backend layout line, decision 8, readiness row.
- `docs/README.md`: lists doc 05.

Roadmap decision: no phase removed or renumbered; the 64 planned phases keep their numbers. New phases use letter suffixes: 8A, 33A, 39A, 39B, 53A, 53B, 53C, 53D. Proposal for launch: 8A, 33A, 39A only. Existing AI phases 24 to 33 are preserved and strengthened (text updates in 24, 25, 29, 33).

Status of the three capabilities: all PLANNED. Implemented: nothing AI-related. Untested: everything.

## 2. What was tested (actually executed)

- Text checks with shell and Python: no em dashes in any new or changed document (the brief forbids them); the brief's phase table still lists phases 0 to 63 in order plus the 8 new suffixed rows; the 17 "Updated" markers in the phase table match the table in docs/05 section 19; cross-references to docs/01 section 17, docs/02 section 22 and docs/03 section 16 exist.
- ZIP integrity test and a file-by-file comparison against the uploaded Phase 4B ZIP (see the final report for the result).

## 3. What was NOT tested

- Nothing was installed, built, typechecked, linted or run. No SQL was written or run. No test suite was run (the existing 4B tests were not run either).
- No design in docs/05 was prototyped. Grants, triggers and the restricted role `app_platform_ai` on hosted Supabase are unverified.
- Provider facts (models, structured outputs, prices, limits, data terms, country availability) are from general knowledge and unverified.
- Aggregation thresholds were not checked against any legal standard or real data.
- Effort estimates are judgment, not measurement.

## 4. Existing blockers (unchanged)

Phase 4B and earlier: nothing installed, built or run; no migration applied; CI results for phases 2, 3, 4A and 4B not reported; Urdu text unreviewed; mobile never opened on a phone; the owner actions in `supabase/README.md`. See brief section 9 items 11 to 27.

## 5. Remaining risks and decisions needing your approval

- Approve docs/05 or send changes. Decisions D1 to D11 (docs/05 section 20) use their defaults until you answer.
- D7 launch scope: only 8A, 33A, 39A before launch. 33A is the biggest new item; a cut would move 39A after launch.
- D6 aggregation thresholds and legal review before Company AI starts (53A and later).
- D1: customer-chat AI under the same agent governance (changes how phase 24 to 28 are built, not what they do).
- D9: new permission keys require a seed-sync update in 8A; they are not in code now.
- Phase 11 already has an unresolved item (team invites, custom roles, brief item 24) that the new `ai.approve` permission makes more relevant.
- Risk: the AI phases add real scope. The design avoids new infrastructure, but the work is still large for one person.
