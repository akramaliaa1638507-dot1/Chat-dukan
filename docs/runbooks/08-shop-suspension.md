# 8. Shop suspension

Status: written from `supabase/migrations/20261030120200_identity_and_tenancy.sql` (shops.status), the public catalog and web chat routes, docs/05 section 5.1. Not tried.

## Signs
Abuse (spam, fraud, illegal goods), a legal request, non-payment of the plan, or an owner's request to stop.

## First 5 minutes
1. Decide who may decide: suspending is a human, platform-staff action; an AI agent can never do it (docs/05 section 5.1).
2. Write the reason and the person who decided.

## Diagnose
Read what the shop did (audit trail for that `shop_id`) and what is in flight: open orders, pending payments and refunds, queued messages. A suspension must not strand a customer's money: list open paid orders before you act.

## Fix
There is NO admin route or screen to suspend a shop yet. Today it is done in SQL as the database owner on the `public.shops` row: `status` allows `onboarding`, `active`, `suspended`, `closed`. Whether a trigger limits which moves are allowed was not checked: try the statement on staging first.
1. `update public.shops set status = 'suspended' where id = '<shop id>';` (changes data).
2. The public catalog page and the web chat answer 404 for a suspended shop (same as an unknown slug). Whether the dashboard, the API routes, the worker and the WhatsApp intake also stop was NOT confirmed: test each on staging.
3. To stop AI for the shop immediately, add a shop kill switch in `public.ai_kill_switches` (scope `shop`, a reason) or turn off the shop's AI; the gateway also pauses a shop by itself after repeated refusals.
4. To release: set `status` back to `active` and release the kill switch.

## Verify
Public pages give 404; a test message to the shop's number is not answered by AI; the shop's staff see the expected state; open orders are handled by the plan you made.

## After
Tell the owner in plain words what happened and how to appeal. Record the decision.

## Gaps
No admin route, no audit row written by a suspension done in SQL (write a manual note in the incident log), and the reach of `suspended` in code was not confirmed beyond the two public pages.
