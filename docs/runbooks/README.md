# Runbooks (phase 155, old name 56 part 2)

Written 2026-12-22 by Claude. **Written from the code and the migrations, without a database, a server or an incident. No runbook has been tried.** Where a step names something that was not confirmed in the code, it says so (a "Gaps" section at the end of each one). Read a runbook once in calm, on staging, before you need it.

How every runbook is built: Signs, First 5 minutes (stop the damage, do not fix yet), Diagnose, Fix, Verify, After, Gaps. Commands that change data say so. Run SQL as the database owner on a copy first when you can.
Before any of them: `incident-response.md` (who does what, how bad is it, what to tell merchants).

| # | Runbook | When |
| --- | --- | --- |
| 1 | `01-webhook-failures.md` | WhatsApp or payment events are refused, late or missing |
| 2 | `02-stuck-queue.md` | Jobs wait too long, replies are late |
| 3 | `03-dead-letter-replay.md` | Jobs gave up (dead letters) |
| 4 | `04-database-restore.md` | The database is lost or damaged |
| 5 | `05-key-compromise-and-rotation.md` | A key or token may have leaked, or a planned rotation |
| 6 | `06-ai-provider-outage.md` | The AI provider is down, slow or failing |
| 7 | `07-suspected-cross-tenant-leak.md` | One shop may have seen another shop's data |
| 8 | `08-shop-suspension.md` | A shop must be stopped (abuse, fraud, legal) |
| 9 | `09-payment-mismatch.md` | A payment amount, proof or status looks wrong |
| 10 | `10-provider-rate-limiting.md` | A provider answers 429 or throttles |
| 11 | `11-runaway-ai-cost.md` | AI cost is far above budget |
| 12 | `12-agent-cross-scope-leak.md` | An AI agent may have read or written outside its scope |
| 13 | `13-bad-prompt-rollback.md` | A new prompt version makes the AI behave badly |
| 14 | `14-mobile-release.md` | A bad phone app version, or a release to prepare |
| - | `incident-response.md` | Severity levels, roles, messages, review |
| - | `drill-log.md` | Restore drills (phase 154) |

Open gap that touches many runbooks: there is no admin screen or route yet to list unresolved events, to set a platform kill switch, or to suspend a shop. Those steps use SQL as the database owner or an environment setting (see each runbook).
