// Phase 152, scenario (c) of docs/03 section 12 item 8: a pretend AI provider for STAGING. Node 20 or newer, no packages.
//   node loadtests/mock-provider/server.mjs            (listens on 127.0.0.1:8089; PORT and HOST change it; MODE sets the first mode)
// Point the staging backend and worker at it with AI_PROVIDER_BASE_URL_OVERRIDE=http://<this machine>:8089 and a dummy OPENAI_API_KEY of 20 or more characters.
// Use OpenAI only: the answer shape below is the OpenAI chat shape. Written without running: NOT run yet.
//
// Modes (change them while it runs):  curl -X POST localhost:8089/__mode -d '{"mode":"slow","delay_ms":45000}'
//   empty  answers at once with a valid but empty JSON object, so the reply code cannot use it and must fall back to its fixed text
//   slow   waits delay_ms (default 45000, longer than the 30 second provider timeout), then answers like `empty`
//   error  answers at once with an error status (status, default 503)
//   hang   never answers
// Look: curl localhost:8089/__stats   (requests, in flight now, the highest in flight, answers by mode)
import http from "node:http";

const HOST = process.env.HOST ?? "127.0.0.1";
const PORT = Number(process.env.PORT ?? 8089);
const state = { mode: process.env.MODE ?? "empty", delay_ms: 45000, status: 503 };
if (!["empty", "slow", "error", "hang"].includes(state.mode))
  throw new Error(`MODE must be empty, slow, error or hang, not ${state.mode}`);
const stats = {
  requests: 0,
  in_flight: 0,
  max_in_flight: 0,
  by_mode: { empty: 0, slow: 0, error: 0, hang: 0 },
};

const emptyAnswer = JSON.stringify({
  model: "mock",
  choices: [{ message: { role: "assistant", content: "{}" } }],
  usage: { prompt_tokens: 10, completion_tokens: 2 },
});
const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
};

http
  .createServer((req, res) => {
    if (req.url === "/__stats")
      return json(res, 200, {
        ...stats,
        mode: state.mode,
        delay_ms: state.delay_ms,
        status: state.status,
      });
    if (req.url === "/__mode" && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        try {
          const b = JSON.parse(raw);
          if (!["empty", "slow", "error", "hang"].includes(b.mode))
            return json(res, 422, { error: "mode must be empty, slow, error or hang" });
          state.mode = b.mode;
          if (Number.isFinite(b.delay_ms) && b.delay_ms >= 0) state.delay_ms = b.delay_ms;
          if (Number.isInteger(b.status) && b.status >= 400 && b.status <= 599)
            state.status = b.status;
          json(res, 200, state);
        } catch {
          json(res, 422, { error: "send JSON" });
        }
      });
      return;
    }
    // Everything else is a provider call. The body is read and thrown away.
    req.resume();
    const mode = state.mode;
    stats.requests += 1;
    stats.by_mode[mode] += 1;
    stats.in_flight += 1;
    stats.max_in_flight = Math.max(stats.max_in_flight, stats.in_flight);
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        stats.in_flight -= 1;
      }
    };
    res.on("close", finish);
    if (mode === "hang") return;
    if (mode === "error")
      return json(res, state.status, { error: { message: "mock provider error" } });
    if (mode === "empty") return json(res, 200, emptyAnswer);
    // The delay comes from a request to /__mode, so it has an upper limit of 10 minutes.
    let delay = state.delay_ms;
    if (delay > 600_000) delay = 600_000;
    setTimeout(() => json(res, 200, emptyAnswer), delay);
  })
  .listen(PORT, HOST, () =>
    console.log(`mock provider on http://${HOST}:${PORT}, mode ${state.mode}`),
  );
