# 5. Key compromise and rotation

Status: written from `backend/src/secrets/keyring.ts`, `backend/src/secrets/credentials.ts`, `backend/src/jobs/maintenance.ts` and docs/03 sections 5 and 18, not tried.

## Signs
A key, token or password was seen where it should not be (a chat, a screenshot, a public repository, a former helper's device); a provider warns about a leaked key; or a planned rotation is due.

## First 5 minutes
1. S1 if it is a database, master key or provider key that can move money or read customers; S2 otherwise.
2. Find which secret it is (list below) and take away its power FIRST at the provider (revoke or regenerate), then rotate ours. Revoking first stops the use; ours can be repaired after.
3. Do not post the key anywhere while discussing it.

## Diagnose: what can leak and what each one opens
| Secret | Opens | Rotate where |
| --- | --- | --- |
| `SECRETS_KEYS` (master keys) | Decrypts stored shop credentials, if the database is also read | the ring below |
| Database passwords (`DATABASE_URL`, `WORKER_DATABASE_URL`) | The database as that role | Supabase, then the services |
| `WEBHOOK_SECRET_WHATSAPP` | Forging WhatsApp events | Meta app secret, then the API |
| Provider API keys (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`) | Spending our AI money | each provider, then the services |
| Supabase service key and token keys | Everything in the project | Supabase |
| A shop's stored credential (for example a WhatsApp token) | That shop's account | the provider, then reconnect that shop |
Also check whether the leak is in git history (see docs/08 section 6 item 3).

## Fix
**Master key ring** (planned or after a suspected leak):
1. Make a new 32-byte key: `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`.
2. Add it to `SECRETS_KEYS` as a new version (`main:2:<base64>`) next to the old one and set `SECRETS_ACTIVE_KEY="main:2"`, on the API AND the worker. Deploy both.
3. The maintenance job re-wraps stored credentials with the active key (`rewrapStaleCredentials`, in batches). Wait until none is stale (how to count them was not confirmed: check `backend/src/secrets/credentials.ts`).
4. Only then remove the old version from the environment. Removing it early makes the credentials still wrapped with it unreadable.
**Other secrets:** regenerate at the source, set the new value on every service that uses it, redeploy, then confirm the old value no longer works. For `WEBHOOK_SECRET_WHATSAPP` change Meta and the API at the same moment (events in between are refused and retried by the provider).

## Verify
A test WhatsApp message works end to end; an AI reply works; a new login works; the old key is refused by its provider.

## After
Search the logs and audit trail for use of the old key from places you do not know. Record how it leaked and add a scan or a rule. Keep the keys in a vault with two holders (docs/10 section 3).

## Gaps
No count of stale credentials was confirmed; there is no admin screen for rotation. Whether the maintenance job runs often enough in production was not seen. Rotating Supabase token keys can sign everyone out: plan it.
