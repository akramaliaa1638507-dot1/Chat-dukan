# CHANGES: Phase 8A, AI governance foundation (B)

Status: WRITTEN, not built, not typechecked with the real toolchain, not run against a database. Same state as phases 2 to 8 (no internet in the sandbox).

Dependency check: 8A needs shops and RLS (4B), audit with AI columns (6), limits (7) and the isolation registry (8). All are in the ZIP. The brief row says "Pending (proposal: launch; not split)": it fit one reply, so no split was needed.

## 1. What was built
Database (migration `20261102120000_ai_governance.sql`):
- Role `app_platform_ai` (nologin, noinherit, nobypassrls, no table grant, no usage on `private`), empty schemas `platform_ops` and `platform_agg`.
- Permissions `ai.use` and `ai.approve` (owner and admin only). Platform permissions stay in code (`shared/src/ai.ts`), never database rows.
- `private.admin_users` (minimal, closed to every backend role).
- `ai_agents` (platform `company_assistant` seeded off at level 0), `ai_tool_grants`, `ai_budgets`, `ai_kill_switches`: shop-scope row policies, platform rows invisible to backend roles, column-level update grants, no delete for anyone, no client access.
- Human-only guards: every change needs a transaction that declares `app.actor_type = 'user'`; background jobs may only switch an agent off and turn a kill switch on; an agent's scope, shop and kind never change; a grant must match its agent (forged agent id refused).
- `private.ai_is_blocked(shop, kind, tool)` (security definer, one boolean, fails closed).
Backend:
- `app.actor_type` set in every transaction (`user`, `system`, `ai`), new `inAgentTx`.
- Tool registry skeleton (`ToolDefinition`, validation, forbidden keys refused, empty real registry), `evaluateToolAccess` (effective authority of one call: forbidden, registered, scope, agent status, kill switch, grant, principal, autonomy, human permission; sensitive becomes "propose"), `isAiBlocked` (fail closed, environment first), `hashToolInput`, config `AI_DISABLED_SCOPES`.
Shared: AI vocabulary (kinds, statuses, autonomy, risk classes, minimum autonomy per class), `PLATFORM_PERMISSIONS`, `FORBIDDEN_TOOL_KEYS` (35 keys from docs/05 section 5.1), `ai.use` and `ai.approve` in `PERMISSIONS`.
Tests and docs: `supabase/tests/ai_governance.sql`; isolation registry and SQL suite extended by five tables (the conditional `app_platform_ai` check is now active); `run-all.sh` includes the new file; seed-sync test now reads permissions from every migration and checks no platform permission is a database row; docs/01 section 20, docs/03 section 21, docs/05 section 23, READMEs, brief (row 8A, assumption 21, items 69 to 74, log). Phase 8 report moved to `docs/history/`.
Mobile and web: nothing (backend phase, no UI by design); written reason in the brief row.
No new dependency.

## 2. Tests and checks actually run
Stand-in runner (vitest shim on Node's test runner plus `tsx`; not in the ZIP):
1. New: `hash` 3, `kill-switch` 5, `registry` 23, `access` 11, `governance.guard` 15 = 57 checks, all passed. Pool tests 8 of 8 (one new for `inAgentTx`).
2. Regression: isolation guards 13, rate limit 21, secrets 51, audit 16, seed and migration guardrail checks 16: all passed. Every runnable test file passes; four older files (identity, auth, security, countries) cannot load here because supertest or jose is missing.
3. Mutation check: removing the budgets guard trigger from the migration made the guard test fail, as it should.
4. Stub typecheck, strict (packages replaced by `any`): no error besides stub noise. `shared/src/ai.ts` and `permissions.ts` typecheck cleanly on their own. NOT a real typecheck.
Important: the registry and access tests ran on zod 3.23.8 (the only copy available); the project pins zod 4.

## 3. NOT run or verified
- `ai_governance.sql` and the extended `isolation_suite.sql` on a database (SQLSTATE codes, trigger versus row policy order, role switching inside functions are from memory). Migration 6 never ran.
- `isolation.http.test.ts` and every test needing supertest or jose; the registry tests on zod 4; real typecheck, lint, build, CI.
- Not built (later phases): routes to manage agents, creating shop agents, budget enforcement, automatic pause job, run and tool-call tables, executor, Company AI views, memory isolation cases (waits for `ai_memory_items`, 33B), platform-scope audit write path.

## 4. Problems still open
1. Old blockers unchanged: no Supabase project, migrations 1 to 6 never applied, CI never reported, mobile never opened on a phone.
2. Owner action: run migration 6 and `supabase/tests/run-all.sh` on a local Supabase; never give `app_platform_ai` a login before phase 33D.
3. The database cannot prove which actor the backend declares: the human-only rule is a safety net (docs/01 section 20 item 8).
4. Deviations to confirm (brief assumption 21): stricter actor rule than docs/05, no client read of AI tables, environment switch applied on restart, AI permissions only for owner and admin.
5. Still open from earlier phases: master key backup decision (item 49), proxy setting `TRUST_PROXY_HOPS` in production (item 58), SQL suites not in CI (item 65).

Phase 8A complete. Write next for phase 9.
