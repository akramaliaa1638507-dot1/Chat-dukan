import exec from "k6/execution";
import { SharedArray } from "k6/data";
import { env, envNumber, pad, runId } from "./lib/env.js";
import { messageBody, postWebhook } from "./lib/whatsapp.js";

// Phase 150, scenario (e) of docs/03 section 12 item 8: NOISY NEIGHBOURS. 10 noisy shops send many messages while 100 quiet shops send few; the quiet shops must keep
// normal latency. It runs through the webhook (the one door with no per-shop limit), so what it tests is the QUEUE: per-shop fairness in the worker, not the HTTP limits.
// (The HTTP routes cannot be loaded from one machine: the server allows 600 requests a minute per address and 240 per person.)
//
//   Baseline first (quiet shops alone):  -e NOISY_SHOPS=0
//   Full run:  k6 run -e RUN_ID=$(date +%s) -e BASE_URL=... -e WEBHOOK_SECRET=... -e SHOPS_FILE=./data/shops.json loadtests/noisy-neighbours.js
//   Short trial: -e DURATION=1m
// SHOPS_FILE: a JSON list of connected shops, see data/shops.example.json. The first NOISY_SHOPS entries are noisy, the next QUIET_SHOPS are quiet.
const RUN = runId();
const BASE_URL = env("BASE_URL");
const SECRET = env("WEBHOOK_SECRET");
const NOISY = envNumber("NOISY_SHOPS", 10);
const QUIET = envNumber("QUIET_SHOPS", 100);
const NOISY_RATE = envNumber("NOISY_RATE_PER_SHOP", 5); // messages a second per noisy shop (10 x 5 = 50 a second)
const QUIET_RATE = envNumber("QUIET_RATE_PER_SHOP", 0.2); // 100 x 0.2 = 20 a second
const DURATION = env("DURATION", "10m");
const SENDERS = Math.max(1, envNumber("SENDERS_PER_SHOP", 50));

const shops = new SharedArray("shops", () => JSON.parse(open(env("SHOPS_FILE"))));
if (shops.length < NOISY + QUIET)
  throw new Error(`SHOPS_FILE has ${shops.length} shops but ${NOISY + QUIET} are needed`);

const scenario = (rate, name) => ({
  executor: "constant-arrival-rate",
  exec: name,
  rate: Math.max(1, Math.round(rate * 10)),
  timeUnit: "10s", // a whole number of events per 10 seconds, so 0.2 a second works
  duration: DURATION,
  preAllocatedVUs: 20,
  maxVUs: 200,
});

export const options = {
  scenarios: Object.assign({}, NOISY > 0 ? { noisy: scenario(NOISY * NOISY_RATE, "noisy") } : {}, {
    quiet: scenario(QUIET * QUIET_RATE, "quiet"),
  }),
  thresholds: {
    "http_req_duration{scenario:quiet}": ["p(95)<1000", "p(99)<1000"],
    "http_req_duration{scenario:noisy}": ["p(95)<1000"],
    checks: ["rate==1"],
    dropped_iterations: ["count==0"],
  },
};

function send(kind, shopIndex) {
  const shop = shops[shopIndex];
  const i = exec.scenario.iterationInTest;
  const sender = `92300${pad(shopIndex, 3)}${pad(i % SENDERS, 3)}`;
  const body = messageBody({
    phoneNumberId: shop.phone_number_id,
    sender,
    messageId: `wamid.LT${RUN}-${kind}-${shopIndex}-${i}`,
    text: "load test message",
  });
  postWebhook(BASE_URL, SECRET, body, { kind });
}

export function noisy() {
  send("noisy", exec.scenario.iterationInTest % NOISY);
}

export function quiet() {
  send("quiet", NOISY + (exec.scenario.iterationInTest % QUIET));
}

export function handleSummary(data) {
  const text = [
    `RUN_ID ${RUN}   noisy shops ${NOISY}   quiet shops ${QUIET}`,
    "k6 measures only the answer time of the webhook. The fairness result is in the database:",
    `run loadtests/verify/noisy-neighbours.sql with run=${RUN}, and compare the quiet row with the quiet-only baseline (NOISY_SHOPS=0).`,
    "",
  ].join("\n");
  return {
    stdout: text,
    [`loadtests-results-noisy-neighbours-${RUN}.json`]: JSON.stringify(data, null, 2),
  };
}
