# 6. AI provider outage and fallback

Status: written from `backend/src/modules/ai/` (provider adapters, circuit breaker, reply fallback), docs/03 section 7 and the load scenario (c) in `loadtests/README.md`. Not tried on a real outage.

## Signs
AI replies are missing or fixed "the shop will reply shortly" texts appear for many shops; provider errors (429, 5xx, timeouts) in the log; the breaker for a provider and model is open.

## First 5 minutes
1. Check the provider's status page. S2.
2. Customers are safe by design: when the model is unavailable the reply code sends a fixed fallback text (English, Roman Urdu or Urdu) or hands over to the merchant, never an invented answer. Confirm this on one real conversation.

## Diagnose
1. The provider call times out after 30 seconds (`DEFAULT_TIMEOUT_MS`); a key that fails 5 times in its window opens a breaker, which then refuses calls quickly for a while and lets one test call through (state is in memory per process, so the API and the worker each have their own). Calls to a provider with an open breaker fail fast, not slowly.
2. Is it one provider or all? One provider: check that another provider is configured and routed (not confirmed how routes are chosen: read `backend/src/modules/ai/gateway/`).
3. Queue effect: AI jobs wait; see runbook 2.

## Fix
- Wait it out if the fallback is acceptable. Tell merchants (incident-response.md).
- To stop AI calls cleanly (no wasted calls, no cost): set `AI_DISABLED_SCOPES=all` (or `shops`, or `platform`) on the API and the worker and restart: it is read at startup and needs neither the database nor the admin panel. Or turn off the flags `ai.merchant_assistant.enabled` and `ai.company_assistant.enabled` at `/admin/flags` (the customer chat agent has no flag).
- To move to another provider: set its key and route (gap, see below).
- Undo the emergency setting when the provider is back, and watch the first minutes.

## Verify
A customer message gets a normal AI reply again; the queue's oldest age falls; the breaker closes (a success after the open period).

## After
Count affected conversations and how many got the fixed text. If the fallback text was not enough for a shop type, note it.

## Gaps
How to switch routes between providers without a deploy was not confirmed (`ai_providers` handling). The customer chat agent has no flag, only the kill switches and the environment setting. The real outage behaviour was only simulated in the load scenario, which has not run.
