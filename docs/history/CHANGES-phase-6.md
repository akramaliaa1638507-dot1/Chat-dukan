# CHANGES: Phase 6, audit log, secrets encryption, key management (B)

Status: WRITTEN, not built, not typechecked with the real toolchain, not run against Supabase or a database. Same state as phases 2 to 5 (no internet in the sandbox).

Dependency check: phase 6 needs 4B (roles, RLS helpers, `TxRunner`) and 5 (auth). Both are in the ZIP. No blocker for writing it. Blockers for running it are the old owner actions (Supabase project, migrations applied, CI).

## 1. What was built
Database (migration `20261101120000_audit_and_secrets.sql`):
- `public.audit_logs`: append-only (no update, delete or truncate grant, plus triggers that refuse even the owner), scope and AI columns (`scope_type`, `agent_run_id`, `approved_by`), shape checks, 16 KB cap, policies that pin the shop and the acting user. Backend roles write shop-scope rows only.
- `public.integration_accounts` (needed as foreign key), `private.integration_credentials` (envelope encrypted, revoked row holds no secret, size checks, no delete), `private.list_stale_credentials` (ids only, worker only).
Backend:
- `secrets/`: key ring parser, AES-256-GCM envelope encryption bound to shop and account, credential service (put, get, revoke, audited in the same transaction), `rewrapStaleCredentials` for master key rotation (data keys re-wrapped, secrets untouched).
- `audit/`: `writeAudit`, redaction, `pgAuditStore`; route `GET /v1/shops/:shopId/audit` (`audit.read`, paged, read only).
- `TxRunner.inJobTx`, config `SECRETS_KEYS` and `SECRETS_ACTIVE_KEY` (required in production, validated at startup, errors never echo a key), log redaction paths.
Shared: `auditEntrySchema`, `auditPageSchema`.
Docs: docs/01 section 19, docs/02 section 24, docs/03 section 18 (rotation steps, key backup), supabase and backend READMEs, brief (row 6, assumption 18, items 48 to 56, log). Phase 5 report moved to `docs/history/`.
Mobile and web: no screens, written reason: phase 6 is backend only in the plan and nothing user-facing exists yet; an audit viewer comes with Settings (phase 11) or later.
No new dependency.

## 2. Tests and checks actually run
Real vitest, supertest, jose, express, zod and Supabase are not installed here. I used a stand-in runner (a small shim of vitest on Node's test runner plus `tsx`; not part of the project, not in the ZIP):
1. `keyring.test.ts` 16, `envelope.test.ts` 14, `credentials.test.ts` 21 (with an in-memory fake database), `redact.test.ts` 10, `audit-log.test.ts` 6: 67 checks, 67 passed. They cover round trip (including Urdu text), tampering, wrong context, wrong key, rotation without the old key, rollback when the audit write fails, cross-shop access, revoke, batches, partial failure.
2. Migration guard tests (3 old, 6 phase 5, 10 new) run against the real SQL files: 19 of 19 passed (registry seed tests skipped because they need the shared package).
3. Stub typecheck with `tsc` strict plus `noUncheckedIndexedAccess` over all backend files, third-party packages replaced by `any`: no error other than those caused by the stubs. NOT a real typecheck.
All SQL, including the `xmax = 0` upsert, is untested.

## 3. NOT run or verified
- `backend/src/routes/audit.test.ts` (needs supertest and jose), the whole `seed-sync.test.ts` file, config parsing with real zod, every older test, real typecheck, lint, build, CI, screens.
- Migration 5 and `supabase/tests/audit_and_secrets.sql` on a database. Error codes in that test (42501, 23514, CD010) are from memory.
- The credential service against real PostgreSQL (the fake database mimics the rules, it does not run the SQL).
- Behavior on hosted Supabase (default grants, the `private` schema).

## 4. Problems still open
1. Old blockers unchanged: no Supabase project, migrations 1 to 5 never applied, CI never reported, mobile never opened on a phone.
2. DECISION NEEDED: where the backup copy of the master key lives (brief item 49). Losing every copy loses every stored secret.
3. Owner actions: generate the key, set `SECRETS_KEYS` and `SECRETS_ACTIVE_KEY` in Railway (supabase/README, Phase 6 setup).
4. Audit retention deletion and partitioning not built (item 50). Only credential changes are audited so far (item 51).
5. Redaction is a deny-list safety net, not the allow-list the plan asks for (item 53).
6. Rotation is a function only, not scheduled (item 54).
7. Phase 6 defaults need your confirmation (brief assumption 18).

Phase 6 complete. Write next for phase 7.
