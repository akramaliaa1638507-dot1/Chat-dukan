# Load tests (k6, pgbench, a mock provider), phases 150 to 152

Scenarios (a), (e) (phase 150), (b), (f) (phase 151) and (c), (d) (phase 152) of docs/03 section 12 item 8: all six are here. Written WITHOUT running k6 (no k6, no network, no staging here): expect small fixes on the first real run.
Do NOT run these against production: they create customers, conversations and messages.

| Script | Scenario | What it proves |
| --- | --- | --- |
| `webhook-burst.js` | (a) 50 messages a second for 10 minutes into one shop | every call answered 200 within 1 second, nothing lost, a resend is ignored |
| `noisy-neighbours.js` | (e) 10 noisy shops plus 100 quiet ones | quiet shops keep normal latency (worker fairness per shop) |
| `last-unit/run.sh` | (b) 100 clients take the last unit at the same moment | exactly one wins, stock never negative (phase 151, pgbench, straight to the database) |
| `verify/invariants.sql` + a worker kill | (f) kill the worker in the middle of a run | no message, order, payment or stock change twice; nothing stuck (phase 151) |
| `mock-provider/server.mjs` + `verify/ai-slowdown.sql` | (c) the AI provider is slow, failing or hanging while messages arrive | nothing lost, customers only get the fixed fallback text (phase 152) |
| `realtime-hold.js` | (d) 1,000 realtime connections held open | joins succeed, join time, no drops (phase 152) |

All six scenarios of docs/03 are now written. None has been run.
Why only the webhook door: the HTTP routes allow 600 requests a minute per address and 240 per person (`backend/src/ratelimit/policy.ts`), so one load machine cannot load them, and
`RATE_LIMIT_ENABLED` cannot be turned off in production. The webhook allows about 100 events a second per sender address, so 50 a second (scenario a) and 70 a second (scenario e) fit.

## What you need (a staging copy, never production)
1. The backend, the worker and the database running together (the worker must run: processing is what makes events become messages).
2. `WEBHOOK_SECRET_WHATSAPP` set on the backend (any long random value on staging); the same value goes to k6 as `WEBHOOK_SECRET`.
3. Connected WhatsApp numbers: scenario (a) needs one shop with a connected number (its `phone_number_id`). Scenario (e) needs 110 shops, each with its own connected number,
   listed in `loadtests/data/shops.json` (copy the shape of `data/shops.example.json`; the first 10 are the noisy ones). The webhook finds the shop from `phone_number_id` only after the signature is right.
   On staging the numbers can be made up: connect them with the normal onboarding or insert the integration accounts by hand; no message is ever sent to Meta by these tests.
4. k6 installed (https://k6.io). Open the machine with the load to the staging address only.

## Run
```
# Short trial first (30 seconds, 5 a second)
k6 run -e RUN_ID=$(date +%s) -e BASE_URL=https://staging.example -e WEBHOOK_SECRET=... -e PHONE_NUMBER_ID=... -e DURATION=30s -e RATE=5 loadtests/webhook-burst.js
# Real run (10 minutes, 50 a second)
k6 run -e RUN_ID=$(date +%s) -e BASE_URL=... -e WEBHOOK_SECRET=... -e PHONE_NUMBER_ID=... loadtests/webhook-burst.js

# Noisy neighbours: baseline (quiet shops alone), then the full run, with different RUN_IDs
k6 run -e RUN_ID=$(date +%s) -e BASE_URL=... -e WEBHOOK_SECRET=... -e SHOPS_FILE=./data/shops.json -e NOISY_SHOPS=0 loadtests/noisy-neighbours.js
k6 run -e RUN_ID=$(date +%s) -e BASE_URL=... -e WEBHOOK_SECRET=... -e SHOPS_FILE=./data/shops.json loadtests/noisy-neighbours.js
```
Settings: `RATE`, `DURATION`, `SENDERS`, `DUP_PERCENT` (webhook-burst); `NOISY_SHOPS`, `QUIET_SHOPS`, `NOISY_RATE_PER_SHOP`, `QUIET_RATE_PER_SHOP`, `DURATION`, `SENDERS_PER_SHOP` (noisy-neighbours).
`SHOPS_FILE` is relative to the script. With `NOISY_SHOPS=0` k6 may report the noisy threshold as having no data: ignore it for the baseline.

## Read the result
1. k6 prints pass or fail for each threshold (answer time, every answer 200, nothing dropped by k6) and the RUN_ID.
2. k6 sees only what the server ANSWERED. Whether nothing was lost is in the database: wait until the worker has drained the queue, then run
   `psql "<staging>" -v run=<RUN_ID> -f loadtests/verify/webhook-burst.sql` (or `noisy-neighbours.sql`). Rules for passing are at the top of each file.
3. Write the numbers into the brief (a new item) so the next run can be compared. The targets in docs/03 are starting points, revised after the first real measurements.

## After a run
The run leaves customers, conversations and messages on staging (every message id starts with `wamid.LT<RUN_ID>-`). Use a throwaway staging database or delete them by hand.
`loadtests-results-*.json` files are ignored by git.

## Scenario (b): 100 clients, one last unit (phase 151)
```
DATABASE_URL=postgres://... SHOP_ID=<uuid> VARIANT_ID=<uuid> loadtests/last-unit/run.sh      # CLIENTS=100 ROUNDS=3 by default
```
Needs `psql` and `pgbench` (both come with PostgreSQL) and a STAGING variant with no open orders: the script first sets its stock to 1 on hand, 0 reserved (it refuses if the variant has active reservations).
Then 100 clients each run the SAME statement as `reserveLevel` (backend/src/modules/inventory/repo.ts; a guard test keeps them equal) 3 times. Pass when the last query prints `exactly_one_won = t` and `never_negative = t`.
Limits of this test: it loads the database rule (one conditional update, the check constraints), not the whole approval code with real orders. That part (100 real orders approved at once) needs seeded orders and is left for later.

## Scenario (f): kill the worker in the middle of a run (phase 151)
1. Staging with the backend and the worker as SEPARATE processes or containers, and `WEBHOOK_SECRET_WHATSAPP` set (see above).
2. Start a run that lasts long enough: `k6 run -e RUN_ID=$(date +%s) ... -e DURATION=5m -e RATE=30 loadtests/webhook-burst.js`.
3. About 2 minutes in, kill the worker hard (`kill -9 <pid>` or `docker kill <container>`). About 30 seconds later start it again. The backend keeps taking events while the worker is down; they wait in the inbox.
4. When k6 ends, wait until the queue drains (`waiting = 0` in `verify/webhook-burst.sql`), then run `verify/webhook-burst.sql` (events stored = unique events sent, nothing failed) and `verify/invariants.sql`.
5. Pass when every query of `invariants.sql` (except the two "information" ones) returns no rows. The "information" rows show how many events were taken over after the kill (attempts above 1).
Limits: webhook traffic alone makes messages, not orders or payments, so the order, payment and stock checks of `invariants.sql` only find a problem if such rows exist on staging (for example from a run of the chat with orders). A full order flow under a kill is left for later.

## Scenario (c): AI provider slow, failing or hanging (phase 152)
The real providers cannot be slowed on purpose, so a pretend provider is used. STAGING ONLY.
1. Start the mock on a machine the staging backend and worker can reach: `node loadtests/mock-provider/server.mjs` (Node 20 or newer, no packages; `HOST=0.0.0.0` to reach it from another machine, only on a closed network).
2. Start the staging backend AND worker with `AI_PROVIDER_BASE_URL_OVERRIDE=http://<mock machine>:8089` (address only, no path) and `OPENAI_API_KEY=<any 20 or more characters>`. Set no other provider key, because the mock speaks only the OpenAI shape.
   The setting is refused when `NODE_ENV=production`. The test shops need the AI reply turned on and the provider route pointed at OpenAI (shop AI setup); how the routes are chosen was not checked here.
3. Baseline: mock mode `empty` (answers at once with an empty object, so the reply code falls back to its fixed text): `k6 run -e RUN_ID=$(date +%s) ... -e RATE=10 -e DURATION=2m loadtests/webhook-burst.js`.
4. Slowdown: `curl -X POST <mock>:8089/__mode -d '{"mode":"slow","delay_ms":45000}'`, then a new run with a new RUN_ID and `-e RATE=10 -e DURATION=5m`. 45 seconds is longer than the 30 second provider timeout (`DEFAULT_TIMEOUT_MS`), so every call times out. Also try `{"mode":"error","status":529}` and `{"mode":"hang"}`.
   While it runs, watch the queue: `watch -n 10 'psql "<staging>" -Atc "select status, count(*) from private.webhook_events group by 1"'`; the `waiting` number grows. Look at the mock: `curl <mock>:8089/__stats` (in flight now and the highest in flight).
5. Put the mock back to `empty`, wait until the queue drains, then `psql "<staging>" -v run=<RUN_ID> -f loadtests/verify/ai-slowdown.sql`. Rules for passing are at the top of the file.
What it cannot show: the circuit breaker opens after 5 failures in its window (`provider/circuit-breaker.ts`), so a long slowdown should turn into fast fallbacks; compare p95 of the first and the last minutes of the run in the first query.

## Scenario (d): 1,000 realtime connections (phase 152)
```
k6 run -e REALTIME_URL=wss://<project>.supabase.co/realtime/v1/websocket -e SUPABASE_ANON_KEY=... -e TOKENS_FILE=./data/realtime-tokens.json loadtests/realtime-hold.js
# short trial: -e CONNECTIONS=20 -e HOLD_SECONDS=30
```
`TOKENS_FILE` is a JSON list of `{ "shop_id", "access_token" }` (see `data/realtime-tokens.example.json`): the token of a member of that shop with `conversations.read`, because the channel is private and the database checks it (migration 18). Tokens last about an hour; the file is ignored by git.
Connections open at 25 a second (`CONNECT_PER_SECOND`) and are held for 300 seconds (`HOLD_SECONDS`). Passing: p95 of `realtime_join_ms` under 5 seconds, fewer than 1 percent `realtime_join_failed`, under 1 percent `realtime_dropped`.
To see signals arrive, run `webhook-burst.js` against the same shops while the connections are held: `realtime_signals_received` must be above 0.
Check first: the number of connections your Supabase plan allows (not known here; a limit shows up as joins that fail). The Phoenix join message in the script comes from public descriptions, NOT from Supabase's documentation: expect to fix it on the first real run.
