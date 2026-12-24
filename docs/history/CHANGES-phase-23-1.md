# Phase 23-1: merchant notifications, database and backend

Written without a database, a runner or CI (GitHub allowance used up until 30 November 2026). Nothing was built or run.

What is new: a list of notifications per shop, an unread count and "mark all read" per member, per-member switches (in app, email, push), and one event: a stored customer message writes a notification through the outbox (same transaction as the message, worker writes the row).

What is NOT here: screens (23-2), email and push sending, the endpoints table (23-3), order and failed-send notifications, a purge of old rows.

See PROJECT-BRIEF.md items 240 to 244 for decisions to confirm and the most likely first failures.
