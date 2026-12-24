// Phase 150: small helpers shared by the k6 scripts (k6 runs plain JavaScript, not Node: no require, no process.env).
export function env(name, fallback) {
  const v = __ENV[name];
  if (v !== undefined && v !== "") return v;
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing setting ${name}. See loadtests/README.md`);
}

export function envNumber(name, fallback) {
  const n = Number(env(name, String(fallback)));
  if (!Number.isFinite(n) || n < 0)
    throw new Error(`Setting ${name} must be a number of 0 or more`);
  return n;
}

// Every message id of a run starts with wamid.LT<RUN_ID>- so the SQL checks in loadtests/verify can find exactly this run's events.
// RUN_ID is required (not made up here): every virtual user runs this file on its own, so a made-up value would differ between them.
export function runId() {
  const id = env("RUN_ID");
  if (!/^[0-9A-Za-z]{4,20}$/.test(id))
    throw new Error(
      "RUN_ID must be 4 to 20 letters or digits, for example the output of: date +%s",
    );
  return id;
}

export const pad = (n, width) => String(n).padStart(width, "0");
