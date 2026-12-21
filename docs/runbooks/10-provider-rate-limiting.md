# 10. Provider rate limiting

Status: written from `backend/src/modules/whatsapp/send.ts`, the AI provider adapters and `backend/src/ratelimit/policy.ts`, not tried. The limits of the providers themselves (Meta, the AI providers, the payment gateways) were not looked up here.

## Signs
Sends fail or are late with a throttling answer (HTTP 429 or the provider's own code); the log shows repeated provider errors; many messages stay `queued`; one provider's dashboard warns about the quota.

## First 5 minutes
1. Find which provider and which of our keys or accounts. S2 when it affects many shops.
2. Do NOT add workers or retry harder: retries against a limit make it worse and count against the quota.

## Diagnose
1. WhatsApp sends: messages stay `queued` and are retried by the worker; a message that is no longer `queued` is left alone. Known gap (brief item 213): if the worker dies in the middle of a send, the retry can send the same text twice, because Meta's send call cannot say "this is a repeat". Expect a few doubled messages after a crash during throttling.
2. AI calls: a provider that keeps failing opens its breaker (runbook 6); a rate limit shows as errors for that provider and model.
3. Our own limits are separate: per address 600 a minute, per person 240 a minute, per shop and per sensitive route lower (`backend/src/ratelimit/policy.ts`); those answer 429 to OUR clients and are not a provider problem.
4. Which shop causes it: group recent sends or AI calls by shop. One noisy shop can use a shared quota.

## Fix
Slow the source: pause the noisy shop's AI or campaigns (shop kill switch, `PUT /v1/shops/:shopId/ai/limits/kill-switches`, or a lower budget through `.../budgets`); wait for the provider window; ask the provider for a higher quota if the growth is real. Do not raise our own limits to "fix" a provider limit.

## Verify
The throttling answers stop, `queued` messages drain, no new doubled messages.

## After
Record the quota and the shop mix that hit it. Add an alert on throttling answers (not wired yet).

## Gaps
The real quotas of Meta and the AI providers were not checked. There is no per-provider send rate limiter of our own confirmed in the code. The doubled-message gap above is open.
