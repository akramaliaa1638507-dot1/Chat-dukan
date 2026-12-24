import exec from "k6/execution";
import ws from "k6/ws";
import { check } from "k6";
import { SharedArray } from "k6/data";
import { Counter, Rate, Trend } from "k6/metrics";
import { env, envNumber } from "./lib/env.js";

// Phase 152, scenario (d) of docs/03 section 12 item 8: 1,000 REALTIME CONNECTIONS. Holds 1,000 private inbox channels open (the dashboard signals of phase 20) and counts how many join,
// how long a join takes, and how many are dropped before the end. It speaks the Phoenix channel protocol of Supabase Realtime directly. The protocol details below come from public
// descriptions and are NOT checked against Supabase's own documentation (like brief item 255): expect to fix the join message on the first real run.
//
//   k6 run -e REALTIME_URL=wss://<project>.supabase.co/realtime/v1/websocket -e SUPABASE_ANON_KEY=... -e TOKENS_FILE=./data/realtime-tokens.json loadtests/realtime-hold.js
//   Short trial: -e CONNECTIONS=20 -e HOLD_SECONDS=30
// TOKENS_FILE: JSON list of { "shop_id": "<uuid>", "access_token": "<jwt of a member with conversations.read>" }, see data/realtime-tokens.example.json. Tokens last about an hour.
// To see signals arrive while the connections are held, run webhook-burst.js (phase 150) against the same shops in a second terminal: realtime_signals_received must be above 0.
const REALTIME_URL = env("REALTIME_URL");
const ANON_KEY = env("SUPABASE_ANON_KEY");
const CONNECTIONS = envNumber("CONNECTIONS", 1000);
const PER_SECOND = Math.max(1, envNumber("CONNECT_PER_SECOND", 25));
const HOLD = envNumber("HOLD_SECONDS", 300);
const JOIN_TIMEOUT = envNumber("JOIN_TIMEOUT_SECONDS", 10);
const tokens = new SharedArray("tokens", () => JSON.parse(open(env("TOKENS_FILE"))));
if (tokens.length === 0) throw new Error("TOKENS_FILE is empty");

const joinMs = new Trend("realtime_join_ms", true);
const joined = new Counter("realtime_joined");
const joinFailed = new Counter("realtime_join_failed");
const signals = new Counter("realtime_signals_received");
const dropped = new Rate("realtime_dropped");

export const options = {
  scenarios: {
    connections: {
      executor: "constant-arrival-rate",
      rate: PER_SECOND,
      timeUnit: "1s",
      duration: `${Math.ceil(CONNECTIONS / PER_SECOND)}s`,
      preAllocatedVUs: CONNECTIONS,
      maxVUs: CONNECTIONS + 50,
    },
  },
  thresholds: {
    realtime_join_ms: ["p(95)<5000"],
    realtime_join_failed: [`count<${Math.floor(CONNECTIONS * 0.01) + 1}`],
    realtime_dropped: ["rate<0.01"],
  },
};

export default function () {
  const t = tokens[exec.scenario.iterationInTest % tokens.length];
  const topic = `realtime:shop:${t.shop_id}:inbox`;
  const url = `${REALTIME_URL}?apikey=${encodeURIComponent(ANON_KEY)}&vsn=1.0.0`;
  const started = Date.now();
  let isJoined = false;
  let counted = false;
  let endedByUs = false;
  let ref = 1;
  const fail = (socket) => {
    if (!counted) {
      counted = true;
      joinFailed.add(1);
    }
    endedByUs = true;
    socket.close();
  };

  const res = ws.connect(url, {}, (socket) => {
    socket.on("open", () => {
      socket.send(
        JSON.stringify({
          topic,
          event: "phx_join",
          payload: {
            config: {
              broadcast: { ack: false, self: false },
              presence: { key: "" },
              postgres_changes: [],
              private: true,
            },
            access_token: t.access_token,
          },
          ref: String(ref++),
          join_ref: "1",
        }),
      );
      socket.setInterval(
        () =>
          socket.send(
            JSON.stringify({
              topic: "phoenix",
              event: "heartbeat",
              payload: {},
              ref: String(ref++),
            }),
          ),
        25000,
      );
      socket.setTimeout(() => {
        if (!isJoined) fail(socket);
      }, JOIN_TIMEOUT * 1000);
      socket.setTimeout(() => {
        endedByUs = true;
        socket.close();
      }, HOLD * 1000);
    });
    socket.on("message", (data) => {
      let m;
      try {
        m = JSON.parse(data);
      } catch (e) {
        return;
      }
      if (m.topic !== topic) return;
      if (m.event === "phx_reply" && !isJoined) {
        if (m.payload && m.payload.status === "ok") {
          isJoined = true;
          joinMs.add(Date.now() - started);
          joined.add(1);
        } else {
          fail(socket);
        }
      } else if (m.event === "broadcast") {
        signals.add(1);
      }
    });
    socket.on("error", () => {});
  });
  check(res, { "websocket opened": (r) => r && r.status === 101 });
  if (!res || res.status !== 101) {
    if (!counted) joinFailed.add(1);
    return;
  }
  dropped.add(isJoined && !endedByUs);
}

export function handleSummary(data) {
  const v = (name, key) =>
    data.metrics[name] && data.metrics[name].values[key] !== undefined
      ? data.metrics[name].values[key]
      : 0;
  const text = [
    `connections wanted ${CONNECTIONS}   joined ${v("realtime_joined", "count")}   failed ${v("realtime_join_failed", "count")}   signals received ${v("realtime_signals_received", "count")}`,
    "A signal count of 0 is fine unless you also ran webhook-burst.js against the same shops during the hold.",
    "",
  ].join("\n");
  return { stdout: text };
}
