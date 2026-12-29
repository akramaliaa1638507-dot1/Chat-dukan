import { randomUUID } from "node:crypto";
import { screenLabel, type ClientError } from "@chatdukan/shared";

/**
 * Phase 256: sends server errors to Sentry over its envelope endpoint, without the SDK.
 * PRIVACY: an error MESSAGE is never sent (it may hold a phone number or a customer's text). Only the error class name, the code places of the
 * stack and a few short tags leave the server. Sending never throws and never takes longer than `timeoutMs`.
 */
export interface ErrorTags {
  source: "api" | "outbox" | "webhook" | "scheduled" | "crash" | "web" | "android" | "ios";
  method?: string;
  route?: string;
  request_id?: string;
  job?: string;
}
export interface ErrorReporter {
  capture(err: unknown, tags: ErrorTags): Promise<void>;
  /** Phase 257: a report from the web or phone app, already checked against the schema. Has its own limit. */
  captureClient(report: ClientError, requestId: string): Promise<void>;
}

const MAX_PER_MINUTE = 30;
const MAX_FRAMES = 30;

export function parseDsn(dsn: string): { url: string; key: string } | null {
  let u: URL;
  try {
    u = new URL(dsn);
  } catch {
    return null;
  }
  const parts = u.pathname.split("/").filter((p) => p.length > 0);
  const project = parts.pop();
  if (u.protocol !== "https:" || !u.username || !project || !/^\d+$/.test(project)) return null;
  const prefix = parts.length > 0 ? `/${parts.join("/")}` : "";
  return { url: `https://${u.host}${prefix}/api/${project}/envelope/`, key: u.username };
}

/** The stack without its message lines: a message must not slip through as a "frame". Oldest call first, as Sentry wants. */
export function stackFrames(err: unknown): { function: string; filename: string; lineno: number; colno: number }[] {
  if (!(err instanceof Error) || typeof err.stack !== "string") return [];
  let stack = err.stack;
  if (err.message) {
    const at = stack.indexOf(err.message);
    // The message is not where it should be (changed after creation): send no frames rather than risk sending text.
    if (at < 0) return [];
    stack = stack.slice(at + err.message.length);
  }
  const frames = [];
  for (const line of stack.split("\n")) {
    const m = /^\s+at (?:(.+?) \()?([^()]+):(\d+):(\d+)\)?$/.exec(line);
    if (!m) continue;
    const file = (m[2] ?? "").replace(/^file:\/\//, "");
    frames.push({ function: (m[1] ?? "?").slice(0, 100), filename: file.split("/").slice(-3).join("/").slice(0, 200), lineno: Number(m[3]), colno: Number(m[4]) });
    if (frames.length === MAX_FRAMES) break;
  }
  return frames.reverse();
}

export function createErrorReporter(opts: {
  dsn: string;
  environment: string;
  release: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
  onFail?: (reason: string) => void;
}): ErrorReporter | null {
  const target = parseDsn(opts.dsn);
  if (!target) return null;
  const doFetch = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  // Two separate limits: a broken app on many phones must not hide the server's own errors.
  const limiter = () => {
    let windowStart = 0;
    let count = 0;
    return (t: number): boolean => {
      if (t - windowStart >= 60_000) {
        windowStart = t;
        count = 0;
      }
      count += 1;
      return count <= MAX_PER_MINUTE;
    };
  };
  const serverAllowed = limiter();
  const clientAllowed = limiter();
  const send = async (t: number, fields: Record<string, unknown>): Promise<void> => {
    try {
      const eventId = randomUUID().replaceAll("-", "");
      const event = { event_id: eventId, timestamp: t / 1000, level: "error", environment: opts.environment, release: opts.release, ...fields };
      const body = [{ event_id: eventId, sent_at: new Date(t).toISOString(), dsn: opts.dsn }, { type: "event" }, event].map((x) => JSON.stringify(x)).join("\n") + "\n";
      const res = await doFetch(target.url, {
        method: "POST",
        headers: { "content-type": "application/x-sentry-envelope", "x-sentry-auth": `Sentry sentry_version=7, sentry_key=${target.key}` },
        body,
        signal: AbortSignal.timeout(opts.timeoutMs ?? 2000),
        redirect: "error",
      });
      if (!res.ok) opts.onFail?.(`status ${res.status}`);
    } catch {
      opts.onFail?.("no answer");
    }
  };
  return {
    async capture(err, tags) {
      const t = now();
      if (!serverAllowed(t)) return;
      const name = err instanceof Error && /^[A-Za-z0-9_.]{1,60}$/.test(err.name) ? err.name : "Error";
      await send(t, { platform: "node", tags, exception: { values: [{ type: name, stacktrace: { frames: stackFrames(err) } }] } });
    },
    async captureClient(report, requestId) {
      const t = now();
      if (!clientAllowed(t)) return;
      await send(t, {
        platform: "javascript",
        tags: { source: report.platform, route: screenLabel(report.screen), request_id: requestId },
        exception: { values: [{ type: report.name, stacktrace: { frames: report.frames } }] },
      });
    },
  };
}
