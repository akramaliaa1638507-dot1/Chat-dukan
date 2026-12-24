import { Counter } from "k6/metrics";
import { env, envNumber, pad, runId } from "./lib/env.js";
import { messageBody, postWebhook } from "./lib/whatsapp.js";

// Phase 150, scenario (a) of docs/03 section 12 item 8: WEBHOOK BURST. 50 messages a second for 10 minutes into ONE connected shop; every one is answered
// 200 within 1 second, none is lost, and a resent event (same body) is ignored. The numbers are starting points (docs/03).
//
//   k6 run -e RUN_ID=$(date +%s) -e BASE_URL=https://staging.example -e WEBHOOK_SECRET=... -e PHONE_NUMBER_ID=... loadtests/webhook-burst.js
//   Short trial first: add  -e DURATION=30s -e RATE=5
// After the run: loadtests/verify/webhook-burst.sql shows how many events the server STORED and PROCESSED (k6 only sees the answers).
const RUN = runId();
const BASE_URL = env("BASE_URL");
const SECRET = env("WEBHOOK_SECRET");
const PHONE_NUMBER_ID = env("PHONE_NUMBER_ID");
const RATE = envNumber("RATE", 50);
const SENDERS = Math.max(1, envNumber("SENDERS", 200)); // distinct customers; kept small so a run does not create tens of thousands of customers
const DUP_PERCENT = envNumber("DUP_PERCENT", 5); // share of iterations that resend the previous body of the same user

export const options = {
  scenarios: {
    burst: {
      executor: "constant-arrival-rate",
      rate: RATE,
      timeUnit: "1s",
      duration: env("DURATION", "10m"),
      preAllocatedVUs: Math.max(20, Math.ceil(RATE * 2)),
      maxVUs: Math.max(50, Math.ceil(RATE * 6)),
    },
  },
  thresholds: {
    // Answered within 1 second (docs/03 item 3: webhook routes answer in under 1 second typical).
    http_req_duration: ["p(95)<1000", "p(99)<1000"],
    // Every call answered 200 with {"received":true}, duplicates included.
    checks: ["rate==1"],
    http_req_failed: ["rate==0"],
    dropped_iterations: ["count==0"],
  },
};

const unique = new Counter("webhook_unique_events");
const duplicates = new Counter("webhook_duplicate_sends");
let last = null; // the previous body of this virtual user

export default function () {
  if (last !== null && Math.random() * 100 < DUP_PERCENT) {
    postWebhook(BASE_URL, SECRET, last, { kind: "duplicate" });
    duplicates.add(1);
    return;
  }
  const n = `${__VU}-${__ITER}`;
  const sender = `92300${pad(__ITER % SENDERS, 6)}`;
  const body = messageBody({
    phoneNumberId: PHONE_NUMBER_ID,
    sender,
    messageId: `wamid.LT${RUN}-burst-${n}`,
    text: "load test message",
  });
  postWebhook(BASE_URL, SECRET, body, { kind: "new" });
  unique.add(1);
  last = body;
}

export function handleSummary(data) {
  const count = (name) => (data.metrics[name] ? data.metrics[name].values.count : 0);
  const lines = [
    `RUN_ID ${RUN}`,
    `unique events sent: ${count("webhook_unique_events")}   duplicate resends: ${count("webhook_duplicate_sends")}`,
    `Next: run loadtests/verify/webhook-burst.sql with run=${RUN}. Stored events must equal the unique events sent.`,
    "",
  ].join("\n");
  return {
    stdout: lines,
    [`loadtests-results-webhook-burst-${RUN}.json`]: JSON.stringify(data, null, 2),
  };
}
