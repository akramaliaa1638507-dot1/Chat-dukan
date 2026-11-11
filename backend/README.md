# backend

Node.js, Express 5, TypeScript (strict, ESM). API server (`pnpm start`) and background worker (`pnpm start:worker`, phase 18: outbox dispatcher, job queue, scheduled maintenance; see docs/02 section 36).

- `GET /health`: infrastructure route (outside `/v1`, no auth).
- `GET /v1/config/countries`: registry data plus which countries the SERVER has enabled (`ENABLED_COUNTRIES`, default `PK`; replaced by the database in phase 4).
- `GET /v1/me/shops`, `POST /v1/shops`, `GET /v1/shops/:shopId`: profile and shop routes (docs/02 section 21). They need `DATABASE_URL` (role `app_api`, see `supabase/README.md`); without it they answer 503.
- `GET /v1/me`: needs `Authorization: Bearer <Supabase access token>`. The token is verified against the project public keys (JWKS, ES256 or RS256 only; issuer, audience, expiry, role and subject all required). Set `SUPABASE_URL`; without it every token is refused. Identity headers from the client are never read.
- Errors are `application/problem+json` with a server-generated `request_id` (docs/02 section 1).
- Request and response shapes come from `@chatdukan/shared`.
- Run: `pnpm --filter @chatdukan/backend dev` (copy `.env.example` to `.env` first; the backend reads real environment variables, so export them or use your host's env settings).

## Phase 6: audit and secrets
- `src/audit`: `writeAudit(q, entry)` (call inside the transaction of the change; a failed audit write rolls the change back), `redactForAudit`, `pgAuditStore`. Route `GET /v1/shops/:shopId/audit` (permission `audit.read`).
- `src/secrets`: key ring from `SECRETS_KEYS` and `SECRETS_ACTIVE_KEY`, envelope encryption (AES-256-GCM, Node `crypto`), `pgCredentialStore` (put, get, revoke) and `rewrapStaleCredentials` (master key rotation). No route uses them yet.
- Not built or run with the real toolchain. See `CHANGES-phase-6.md` and docs/03 section 18.

## Phase 7: rate limits and hardening
- `src/ratelimit`: `RateLimiter.check(policy, key)` (also for jobs, agents, scopes, providers), memory store behind `RateLimitStore`, HTTP middleware, `DEFAULT_POLICIES`. Set `TRUST_PROXY_HOPS` in production (docs/03 section 19).
- `src/middleware/hardening.ts`: JSON only (415), `Cache-Control: no-store` on `/v1`.
- Not built or run with the real toolchain. See `CHANGES-phase-7.md`.

## Phase 8A: AI governance foundation
- `src/modules/ai/tools`: tool registry skeleton (`ToolDefinition`, `ToolRegistry`, empty real registry) and `evaluateToolAccess` (effective authority of one call, pure function). No executor, no tools, no model calls.
- `src/modules/ai/kill-switch.ts` (`isAiBlocked`, fail closed, `AI_DISABLED_SCOPES`), `hash.ts` (`hashToolInput`).
- `db/pool.ts`: every transaction sets `app.actor_type`; `inAgentTx` added.
- Not built or run with the real toolchain. See `CHANGES-phase-8A.md`.

## Phase 9: privacy
- `src/modules/privacy`: personal data map (`data-map.ts`), handler registry (`handlers.ts`), consent export, service (settings, consent, export, deletion), retention engine, repo. Routes `/v1/shops/:shopId/privacy/*` (`privacy.manage`).
- Until customers exist (phase 19) export and deletion answer `customer_not_found`. See `CHANGES-phase-9.md`.

## Phase 10: onboarding
- `src/modules/onboarding` (repo, service), `src/routes/onboarding.ts` (`/v1/shops/:shopId/onboarding`, needs `settings.write`). Steps, defaults and validation live in the shared package (`shared/src/onboarding`), so backend, web and mobile agree.
- `POST /v1/shops` accepts `Idempotency-Key`. Not built or run with the real toolchain. See `CHANGES-phase-10.md`.

## Phase 11: settings
- `src/modules/settings` (repo, service), `src/routes/settings.ts` (`GET` for any member, `PATCH` needs `settings.write`). Onboarding completion also writes the settings tables. See `CHANGES-phase-11.md`.
