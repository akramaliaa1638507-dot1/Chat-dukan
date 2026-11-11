# CHANGES: Phase 7, rate limiting, abuse protection, security headers (B, plus web headers)

Status: WRITTEN, not built, not typechecked with the real toolchain, not run. Same state as phases 2 to 6 (no internet in the sandbox).

Dependency check: phase 7 needs auth (4A), shops (4B) and the audit route (6). All are in the ZIP. No blocker for writing it; blockers for running it are the old owner actions.

## 1. What was built
Backend (`backend/src/ratelimit`):
- `RateLimiter.check(policy, key)` and `peek`, a memory store behind a `RateLimitStore` interface (bounded memory), IPv6 counted per /64, principal keys (`user`, `shop`, `agent`, `scope`, `provider`, `ip`) so jobs, the AI gateway and adapters can use the same limiter later (the "per agent, scope and human principal" update).
- HTTP limits in order: per IP (before the body is read, `/health` exempt), token failures per IP, per user, per shop (after the membership check, keyed by the verified shop, so strangers cannot burn another shop's budget), create shop, audit read. 429 `rate_limited` with `Retry-After` and `RateLimit-*` headers.
- `requireAuth` marks token failures; second-factor and email refusals are not counted.
- Hardening: JSON only under `/v1` (415), `Cache-Control: no-store`, closed CSP and `Referrer-Policy: no-referrer` on API answers, server header and request timeouts, config `TRUST_PROXY_HOPS` and `RATE_LIMIT_ENABLED` (production refuses `false`), startup warning when proxy hops is 0 in production.
Web: security headers in `frontend/next.config.mjs` (no CSP, reason in docs/03 section 19 item 9).
Mobile: nothing needed (no screen or API client change); written reason: phase 7 is a backend phase. Clients must handle 429 and `Retry-After` when screens are built.
Docs: docs/02 section 25, docs/03 section 19, backend README, brief (row 7, assumption 19, items 57 to 63, log). Phase 6 report moved to `docs/history/`.
Deviation: own limiter instead of express-rate-limit (docs/03 section 19 item 1). No new dependency.

## 2. Tests and checks actually run
Stand-in runner (vitest shim on Node's test runner plus `tsx`; not in the ZIP):
1. `store.test.ts` 4, `limiter.test.ts` 6, `keys.test.ts` 5, `middleware.test.ts` 6: 21 checks, 21 passed (windows, bounded memory, fail open and fail closed, IPv6 /64, 429 and headers, token failure counting, second limit shows the smaller headroom).
2. Re-ran phase 6 checks after the changes: 67 of 67 passed.
3. Stub typecheck with `tsc` strict over all backend files (packages replaced by `any`): no error other than stub noise. NOT a real typecheck.

## 3. NOT run or verified
- `backend/src/ratelimit/app.test.ts` (HTTP level: user, IP, shop, stranger, token failures, mfa not counted, create shop, 415, headers, disabled in non-production). Written, needs supertest and jose.
- Express `trust proxy` and `req.ip` behavior, Helmet option names (from memory), Next.js `headers()`, real zod config parsing, every older test, real typecheck, lint, build, CI, screens.
- Anything behind a real proxy (Railway). Values of the limits and timeouts are guesses.

## 4. Problems still open
1. Old blockers unchanged: no Supabase project, migrations never applied, CI never reported, mobile never opened on a phone.
2. OWNER ACTION: set `TRUST_PROXY_HOPS` correctly in production and check Supabase's own auth rate limits.
3. Counters are per instance (memory). Shared store needed for more than one instance.
4. No web CSP yet. No per-customer, webhook, provider or AI-budget limits yet (later phases). Password brute force is Supabase's job.
5. Limits are guesses; carrier NAT makes per-IP limits blunt. Phase 7 defaults need your confirmation (brief assumption 19).
6. Still open from phase 6: master key backup decision (item 49).

Phase 7 complete. Write next for phase 8.
