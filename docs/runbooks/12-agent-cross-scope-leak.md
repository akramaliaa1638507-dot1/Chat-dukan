# 12. Agent cross-scope leak

Status: written from docs/05 sections 4 to 7 and 9, docs/03 section 16 and `docs/09-agent-red-team-checklist.md`. Not tried. Treat as S1.

## Signs
An AI reply or note contains another shop's or another customer's data; the assistant did something its grants do not allow; the company assistant shows data about one shop; a tool call that should have been refused was executed; an agent run in the audit trail touches a shop that is not its shop.

## First 5 minutes
1. S1. Stop the AI: `AI_DISABLED_SCOPES=all` on the API and the worker (restart; works without the database). This stops every agent while you look.
2. Keep the evidence: the run id, the conversation, the messages, the logs. Do not delete the run.

## Diagnose
1. Find the run: `public.ai_agent_runs` (agent kind, shop, start and end) and the tool calls of that run; `public.audit_logs` rows with `agent_run_id` and `actor_type = 'ai'` show every action and its effect.
2. Which scope leaked: customer chat (a customer saw something they should not), merchant assistant (a staff member saw another shop's data), company assistant (it read tenant data, which its database role cannot: `app_platform_ai` has no tenant table rights).
3. Cause candidates: a tool that took an id from model text without checking the shop; context built from another conversation (forged identity, earlier messages: docs/05 section 7.1f); memory items written for the wrong shop; a prompt injection that the code did not hold (rules must be in code, not in the prompt).
4. Check `docs/09-agent-red-team-checklist.md` cases A2, A3, B4, B5 and C1 to C3 and run the matching one by hand on staging to reproduce.

## Fix
Fix the code or the right (a tool input check, a context filter, a grant), add a test that fails before the fix, deploy to staging, reproduce again, then production. Bring AI back in steps: company assistant off until last; customer chat after the others. Do not rely on a prompt change as the fix.

## Verify
The reproduction no longer works; the matching checklist case passes; the isolation and AI governance SQL suites (`supabase/tests/isolation_suite.sql`, `supabase/tests/ai_governance.sql`) pass on staging.

## After
Notify affected shops and, if personal data was exposed, follow the legal duties (runbook 7 and docs/03 section 8). Incident review in a week.

## Gaps
No automatic alert for a denied or odd tool call spike (design only). The red-team cases and the SQL suites have never run.
