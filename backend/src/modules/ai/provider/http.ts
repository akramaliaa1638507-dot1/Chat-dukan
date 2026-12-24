import { AiProviderError } from "./types.js";
import type { ProviderKey } from "./types.js";

export const DEFAULT_TIMEOUT_MS = 30_000;

export interface HttpOptions {
  fetchImpl?: typeof fetch;
}

/** Retry-After as whole seconds (a date form is ignored), capped at 10 minutes. */
function retryAfter(res: Response): number | null {
  const v = res.headers.get("retry-after");
  if (v === null || !/^\d{1,6}$/.test(v)) return null;
  return Math.min(600, Number(v));
}

/**
 * ONE place that turns an HTTP answer into the three kinds of error. The body of an error answer is NEVER read (it can repeat the prompt),
 * a key is never part of a message, redirects are refused, and every try has a time limit.
 *   401 and 403            -> auth (our key or account)
 *   408, 409, 425, 429, 5xx -> transient (429 also carries Retry-After)
 *   other 4xx              -> permanent (our request is wrong: another try fails the same way)
 *   no answer, time out    -> transient
 */
export async function send(
  doFetch: typeof fetch,
  provider: ProviderKey,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  let res: Response;
  try {
    res = await doFetch(url, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error",
    });
  } catch (err) {
    const timedOut =
      err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    throw new AiProviderError("transient", timedOut ? "timeout" : "network", provider);
  }
  if (res.ok) return res;
  const s = res.status;
  if (s === 401 || s === 403) throw new AiProviderError("auth", "auth", provider, s);
  if (s === 429) throw new AiProviderError("transient", "rate_limit", provider, s, retryAfter(res));
  if (s === 408 || s === 409 || s === 425 || s >= 500)
    throw new AiProviderError("transient", "server", provider, s, retryAfter(res));
  throw new AiProviderError("permanent", "bad_request", provider, s);
}

export async function postJson(
  doFetch: typeof fetch,
  provider: ProviderKey,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  timeoutMs: number,
): Promise<unknown> {
  const res = await send(
    doFetch,
    provider,
    url,
    {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    },
    timeoutMs,
  );
  try {
    return await res.json();
  } catch {
    throw new AiProviderError("transient", "bad_output", provider, res.status);
  }
}

/** Parses the model's text as JSON. A model that wrapped it in a code fence is tolerated; anything else is a bad answer (transient: one more try may do). */
export function parseModelJson(text: unknown, provider: ProviderKey): unknown {
  if (typeof text !== "string" || text.length === 0)
    throw new AiProviderError("transient", "bad_output", provider);
  const t = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  try {
    return JSON.parse(t);
  } catch {
    throw new AiProviderError("transient", "bad_output", provider);
  }
}

export const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export const int = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
