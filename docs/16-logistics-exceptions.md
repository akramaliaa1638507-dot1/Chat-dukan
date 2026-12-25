# Logistics exception agent (old phase 40B)

The rules of the agent are in docs/05 section 25, item 7. Old 40B is split (rule 2):

| Phase | What | Status |
|---|---|---|
| 177 | Migration 67 (`delivery_exceptions`) and the fixed rules that find a problem | written, not run |
| 178 | The job that runs the rules and stores the problems; read route | written, not run |
| 179 | Migration for the agent kind `logistics_exception` with the TypeScript kind list and seed test | written, not run |
| 180a | Migration 69 (advice table) and the two tools: context, advise (codes only) | written, not run |
| 180b | Worker side of the run: start job, prepare, dispatch | written, not run |
| 180c | Routes (switch on, ask, read advice) and budget kind | written, not run |
| 180d | SQL test for migrations 69 and 70. Route tests still missing. Provider re-selection is not in | written, not run |
| 181 | Web screen (mockup approved), migration 70 (advice may be renewed after 24 hours) | written, not run |
| 182 | Phone screen | written, not run |

Thresholds to confirm: a delay is 72 hours with no news; repeated failure is 2 failures.
