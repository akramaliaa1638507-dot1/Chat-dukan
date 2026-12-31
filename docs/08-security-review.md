# 08. Security review (phase 153, old name 55 part 4)

Written 2026-12-22 by Claude. Status: **a review of the code and the migrations as text. Nothing was run against a database, no penetration test, no dependency audit (no network here).**
It is not a claim that the system is secure. It lists what was checked, what was found, and what a person or a third party must still do before launch.

## 1. What was done
1. A repeatable scan, `scripts/security-scan.mjs` (plain Node). Run it with `node scripts/security-scan.mjs`. The test `backend/src/security-scan.guard.test.ts` runs it, so a new finding fails the tests.
2. A manual read of the places the scan flags, and of the places listed in section 3.
3. A check that the tools an agent can call are exactly the known list and contain none of the forbidden actions of docs/05 section 5.1 (`backend/src/security-scan.guard.test.ts`).
4. The agent red-team checklist, `docs/09-agent-red-team-checklist.md`.

## 2. Result of the scan (1,443 files, 63 migrations, 85 tables of the public schema)
| Check | Result |
| --- | --- |
| Every table of the public schema has row level security switched on in some migration | 85 of 85 |
| A function that runs with its owner's rights (`security definer`) without a fixed `search_path` | none |
| A right given to `anon` or to `public` in a migration | none |
| A key, a token or a private key written into a file | none |
| `eval`, `new Function`, `innerHTML =`, `dangerouslySetInnerHTML` in code that is shipped | none |
| `console.log` and similar in the backend (it must use the logger, which hides secrets) | none |
| A read of `process.env` in the backend outside `config.ts` | 3 kinds, all reviewed: the environment is passed on to the code that reads named secrets, or a warning says one is missing |
| A SQL text with a part built at run time | 14 places, all reviewed (section 4) |
The scan also proved itself on a bad sample (one of each finding was found).

## 3. Read by hand (evidence, not proof)
| Area (docs/03) | What was seen |
| --- | --- |
| 2 Authentication | The token check accepts only asymmetric algorithms and requires issuer, audience, expiry, role and subject (`backend/src/auth/token-verifier.ts`). |
| 6 API, webhook, input | `helmet` is on, `x-powered-by` is off, CORS allows the one web address from the settings, JSON bodies are limited to 100 kb (1 mb for product import), the proxy depth is a setting. The WhatsApp signature and the web chat token are compared with `timingSafeEqual`. |
| 4 Row level security | The tables of phases 146 to 148 (`feature_flags`, `feature_flag_changes`) are closed to every role and are read and written only through definer functions that check the admin role. The isolation suite (`supabase/tests/isolation_suite.sql`) lists them. |
| 5 Secrets | Provider keys are read from the environment in `config.ts`. The new staging setting `AI_PROVIDER_BASE_URL_OVERRIDE` is refused when `NODE_ENV` is production (`backend/src/loadtests-ai-realtime.guard.test.ts`). |
| 7 AI | The agent tools registered in the code are a fixed list of 13 (section 5); none is a payment, role, secret, SQL or URL tool. Kill switches fail closed (`backend/src/modules/ai/kill-switch.test.ts`). The ai flags of phase 147 block a call when they cannot be read. |

## 4. SQL built at run time (14 places)
All are of the same kinds and were read:
1. A fixed list of column names (`COLS`, `COLUMNS`) joined into a `select`.
2. A list of fixed conditions joined with " and " (`clause`, `where`) in the catalog, customer, inventory and recommendation lists. Every value is a numbered placeholder (`$1`, `$2`). Search text goes through `likePattern` and a placeholder.
3. `update ... set` lists: the column names come from fixed lists or fixed words in the code; `setClause` in the catalog throws on a column that is not allowed.
4. A fixed `for update` suffix.
5. A fixed date format around a fixed column (feature flags admin).
Limit of the check: the scan only sees SQL texts that start and end on one line with the call. A longer text built in a variable (for example `from` in `backend/src/modules/inventory/repo.ts`) was read by hand in this phase but a new one is not seen by the scan.

## 5. The agent tools (the real list)
The tools that the code registers (each file in `backend/src/modules/ai/tools/` that calls `registry.register`) are 13:
`catalog.price_change`, `conversation.note_add`, `conversation.request_human`, `followup.create`, `inventory.count_correct`, `logistics.exception_advise`, `logistics.exception_context`, `refund.recommend`, `refund.request_create`, `shop.cashflow_summary` (phase 285: read only, shop totals, no names), `shop.cod_cash_overview`, `shop.delivery_overview`, `shop.payment_overview`, `shop.refund_candidates`, `shop.refund_overview`, `shop.sales_summary`.
No platform tool is registered yet (the company assistant reads reports through its own job, not through tools). Tool keys that appear only in test files (for example `shop.add_note`, `platform.ai_cost_report`, `shop.draft_reply`) are made up for tests and are not offered to a model.
A new tool fails `backend/src/security-scan.guard.test.ts` until a person adds it to the list there on purpose. A refund is only recommended or requested; approval and execution are human routes (docs/05 section 8.5).

## 6. Open items (nothing here was invented to fill a list)
1. **No real run.** Phases 89 to 153 and migrations 54 to 60 have never run. Every isolation, privacy and role test in `supabase/tests/` is unrun. Row level security that is "switched on" is not the same as row level security that is right: only the SQL suites show that. This is the biggest open risk.
2. **Dependencies.** `pnpm audit` was not run (no network). The ignored advisories in `SECURITY-AUDIT-NOTES.md` were not re-checked.
3. **Secrets in git history** were not searched (no tool here). Run a secret scanner over the whole history before the repository is shared.
4. **Country switch rights.** Engineer and super_admin can both switch a country on (phase 148). Decide whether only super_admin should.
5. **Staging override** (phase 152) is safe in production by a startup check, but on staging it can send AI calls elsewhere by a settings mistake. Accepted only if the owner says so.
6. **Admin screen** (phase 149) hides buttons by role but the server decides on every call; the browser behaviour was never seen.
7. **Realtime join** (phase 152) and WhatsApp payload shapes come from public descriptions, not from the providers' documents.

## 7. What this scan cannot see
Wrong logic (a policy that lets the wrong person in), a route that forgets to check permission, a secret inside an image or a long text, data leaking through a log line that is built from a variable, a dependency with a known hole, the live settings of Supabase, Meta and the hosting, and anything that only shows at run time.

## 8. Before launch (needs a person or a third party)
1. Run all SQL suites and the isolation suite on a real database; fix what fails.
2. An independent review of the row level security policies and of every definer function.
3. A penetration test of the API, the webhook, the admin routes and the public catalog and web chat pages.
4. Run the six load scenarios and the red-team checklist (`docs/09-agent-red-team-checklist.md`), and write the results in the brief.
5. A dependency audit with network, and a secret scan of the git history.
