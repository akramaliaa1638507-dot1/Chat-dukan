# 7. Suspected cross-tenant leak

Status: written from the isolation design (docs/03 section 4, `backend/src/isolation/registry.ts`, `supabase/tests/isolation_suite.sql`), not tried. **Treat as S1.**

## Signs
A merchant says they saw another shop's customer, order, product or message; a customer sees another customer's data; a log or audit line shows a row read or written under the wrong shop.

## First 5 minutes
1. S1. Write down exactly what was seen, by whom, when, and on which screen or route. Ask for a screenshot.
2. Contain: roll back the most recent deploy if the report started after one; if you can name the route, take that route down. For AI, set `AI_DISABLED_SCOPES=all` (runbook 12). Do not delete data.
3. Keep logs: copy them before any restart.

## Diagnose
1. **Reproduce on staging** with two test shops: repeat the steps as shop A and look for shop B's data. Run `supabase/tests/run-all.sh` (the isolation suite) on staging after loading the production schema; any failure is a lead.
2. **Find the access in the audit trail:** `public.audit_logs` has `shop_id`, `actor_type`, `actor_id`, `action`, `entity_type`, `entity_id`. Look for the actor's actions on entities of another shop around the time.
3. **Common causes:** a query without `shop_id` in a repository (the security scan `scripts/security-scan.mjs` does not see this); a cache key without the shop; a definer function that returns rows across shops; a route that takes the shop id from the client; a public page (catalog, web chat) answering for the wrong slug.
4. Count how many shops and people could have been exposed, and for how long.

## Fix
Fix the query or the policy, add a test that fails before the fix (an isolation case), deploy to staging, repeat the reproduction, then production. Notify as the law and docs/03 section 8 require, after the facts are known.

## Verify
The reproduction no longer shows data; the isolation suite passes; a second person tries to break it.

## After
Full incident review within a week. Add the case to the red-team and isolation lists.

## Gaps
No automatic detection of a cross-shop read (the alert list is design). The legal notice duties per country were not worked out here. The isolation suite has never run.
