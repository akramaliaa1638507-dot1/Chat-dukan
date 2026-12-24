# 13. Bad prompt rollback

Status: written from `backend/src/routes/ai-prompts.ts` and `backend/src/modules/ai/prompts/service.ts` (a prompt version moves approved or retired to active; the old active one is retired by the database). Not tried.

## Signs
After a prompt version was activated the AI answers wrongly, rudely or off topic, refuses everything, or ignores rules; merchants complain; the share of hand-offs or fixed fallback texts jumps.

## First 5 minutes
1. Find which shop and which prompt version (the activation is in the audit trail with the person who approved it).
2. If the damage is big or unclear, pause that shop's AI (shop kill switch) while you roll back.

## Diagnose
`GET /v1/shops/:shopId/ai/prompts` lists the versions and their status (draft, submitted, approved, active, retired). Find the version that was active before the bad one: it is `retired`.

## Fix
Roll back = activate the previous version again. `POST /v1/shops/:shopId/ai/prompts/:id/activate` on the OLD (retired) version: the service accepts `approved` or `retired` and the database retires the current active one. The caller needs the `ai.approve` right. If you cannot name a good old version, retire the bad one (`.../retire`) so the agent falls back to the built-in prompt (what the agent does with no active prompt was not confirmed: check before relying on it).

## Verify
Send three test messages from a customer phone (a normal question, a price question, an attempt to push the AI around) and read the answers; the fixed-text and hand-off shares return to normal.

## After
Find why the bad version passed review (the evaluation gate: docs/05 section 15). Add a case to the evaluation set that would have caught it. Release the shop's kill switch.

## Gaps
Platform-wide prompts (not per shop) and who may roll them back were not looked at. There is no one-click rollback screen; this uses the routes.
