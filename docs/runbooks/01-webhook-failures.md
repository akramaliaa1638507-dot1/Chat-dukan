# 1. Webhook failures

Status: written from the code (`backend/src/routes/webhooks.ts`, `backend/src/webhooks/`), not tried. Phase 17 notes: docs/03 section 30.

## Signs
Customers write on WhatsApp and nothing appears in the inbox; the provider shows failed deliveries to our address; the log shows `WEBHOOK_SECRET_WHATSAPP is not set: every WhatsApp event is refused`; many 401 answers on `/webhooks/whatsapp`.

## First 5 minutes
1. Do not change the secret yet. Check the provider dashboard: is it sending, and what status does it get?
2. S2 if all shops are affected, S3 if one shop.

## Diagnose
1. **Our side or theirs?** Count recent events: `select status, count(*) from private.webhook_events where provider_key = 'whatsapp' and received_at > now() - interval '1 hour' group by 1;`. Rows arriving means the door works and the problem is later (runbook 2).
2. **Secret missing or wrong:** every refusal is the same 401 on purpose (nothing is leaked). A missing or short secret (under 16 characters) refuses everything. Compare `WEBHOOK_SECRET_WHATSAPP` on the API service with the app secret in the Meta app.
3. **Wrong address count behind a proxy:** the failure budget counts per address. If `TRUST_PROXY_HOPS` does not match the real number of proxies, real traffic can look like one address and be refused after failures (docs/03 section 30 item 6).
4. **Unknown or doubled account:** the shop comes from the provider account id after the signature check. Two shops claiming one phone number id means nobody receives the event. Check `integration_accounts` for the number.
5. **Replay window:** a request with an old signed timestamp is refused. Check the server clock.

## Fix
Set the right secret on the API service and redeploy; fix `TRUST_PROXY_HOPS`; disconnect the duplicate account of the wrong shop. The provider retries for a while: do not ask customers to write again until you have checked the inbox.

## Verify
Send a test message from a phone to the shop's number; a row appears in `private.webhook_events` with `signature_verified` true and becomes `processed`. Run `loadtests/webhook-burst.js` with a short run on staging if you changed the door.

## After
Add the cause to the incident note. If events were lost (the provider stopped retrying), list the gap in time and tell the affected shops.

## Gaps
No admin list of unresolved events (docs/03 section 30 item 8). No alert on the webhook error rate yet. The retry period of the provider was not checked here.
