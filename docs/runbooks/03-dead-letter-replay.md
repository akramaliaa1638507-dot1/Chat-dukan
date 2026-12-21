# 3. Dead letter replay

Status: written from `supabase/migrations/20261112120000_job_queue.sql` (`private.list_dead_letters`, `private.replay_dead_letter`), not tried.

## Signs
The log shows `dead letters are waiting`; `private.queue_stats()` shows rows with a dead status.

## First 5 minutes
Do not replay yet. A job that died will die again if the cause is still there, and a replay of a money or message job can do the action twice if the job is not safe to repeat.

## Diagnose
1. List them (as the database owner): `select * from private.list_dead_letters(50, null);` (the second argument pages by time).
2. For each source and error, find the cause: a bad payload, a provider that was down, a bug, a missing right. Group by source first.
3. Decide per source whether a replay is safe. Webhook inbox events and sends are written to be idempotent (docs/02 section 7, docs/03 section 30); anything else: read the handler first.

## Fix
Fix the cause (deploy, setting, provider). Then replay one: `select private.replay_dead_letter('<source>', '<id>');` (returns true when it was queued). Replay one, watch it succeed, then the rest. The replay is audited.

## Verify
The row leaves the dead list and the entity reaches its normal end state (message sent, event processed). Re-run `private.list_dead_letters` to confirm nothing new died.

## After
Add a test or an alert for the cause. Tell the shop if a customer waited long.

## Gaps
Both functions are granted to `app_worker` only (not to an admin role or an admin route), so a person needs the database owner. No admin screen. Which sources exist and which are safe to replay was not listed here.
