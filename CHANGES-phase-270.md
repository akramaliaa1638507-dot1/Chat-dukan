# Phase 270: switch for the company AI agent

## Why
The platform `company_assistant` agent is seeded `disabled` and nothing changed it. Shared prompt checks need it `active`, so every check would end as `no_agent` and AI replies could never be set up.

## Built
- Migration 109, `GET`/`POST /v1/admin/ai-setup/agent`, switch on `/admin/ai-setup` (engineer and super admin change it, with a reason, logged).
- Unit test, SQL test (added to run-all.sh).

## Note
Switching it on also starts the automatic company reports.

## NOT tested
- Migration 109, SQL test, vitest, typecheck, lint, CI.
