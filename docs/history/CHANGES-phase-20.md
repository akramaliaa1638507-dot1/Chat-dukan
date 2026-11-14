# CHANGES-phase-20.md (realtime updates for the inbox)

Nothing was built, installed or run: the sandbox has no network, no database, no Supabase CLI. Done with plain Node only: syntax parse of every new and changed file, the logic of the two guard test files (via a small stand-in for vitest), the earlier CI guard test.

## Choice made (owner may overrule)
Supabase Realtime in "Broadcast from Database" mode on a PRIVATE channel, signals with ids only, instead of streaming table rows or server sent events from the backend. Why: Supabase Realtime is already in the stack (brief 3.2); clients cannot read tenant tables (so a row stream would need a client read policy that ignores `conversations.read`); server sent events would need the backend to hold connections and share events between instances. A signal never carries data, so the API keeps every permission and privacy rule.

## 1. What was built
1. Migration 18 `20261114120000_realtime_signals.sql`: `private.signal_inbox` and three trigger functions (security definer, empty search path, best effort), triggers on messages, conversations and customers, `private.can_listen_inbox`, select policy `inbox_signals_receive` on `realtime.messages` (member with `conversations.read` only; no insert policy). Skips quietly on a database without Realtime.
2. `supabase/tests/realtime.sql` (added to `run-all.sh`).
3. `shared/src/realtime/`: adapter interface, signal schema and targets, 300 ms batcher, live status. Hooks `RealtimeProvider`, `useInboxRealtime`; `use-conversations.ts` polls every 15 s, or 60 s while live; `conversationsRoot` and `customersRoot` exported. `INBOX_REFRESH_MS` moved to `realtime/live-status.ts`.
4. `frontend/lib/realtime.ts` and `mobile/src/realtime.ts` (the only places that know Supabase Realtime), `getSupabaseClient` exported from both `supabase-auth.ts`, providers and shells wired (only for a ready shop and `conversations.read`).
5. Tests: `realtime.test.ts` (topic shape, targets, batcher with fake timers, live status), `realtime.guard.test.ts` (ids only, security definer, no insert policy, adapters private and listen-only, no Supabase in shared, signal only invalidates).
6. Docs: brief (row 20, items 186 to 192, item 169 changed, log), docs/01, docs/02 section 39, docs/06 row 20, supabase/README. The CI report moved to docs/history.

## 2. What was tested
Syntax of all new and changed files; the logic of both guard tests and of the CI guard against the real files, with a stand-in runner (14 and 13 checks pass). The unit test file was not run.

## 3. What was NOT tested
Migration 18 on a database, `realtime.send` and `realtime.topic()` in the CLI version, `realtime.sql`, supabase-js typings in the adapters, typecheck of anything React or Supabase, a real signal from a phone or browser, reconnect, the Realtime dashboard setting.

## 4. Problems still open
Brief items 186 to 192, especially: owner action to turn off "Allow public access" in the Supabase Realtime settings (187), one stored row per signal (188), a removed member may keep receiving id-only signals until the channel rejoins (189), no unread badge or notifications yet (190). Items 168, 170 to 174 and 181 to 185 still apply.

Next: phase 21.
