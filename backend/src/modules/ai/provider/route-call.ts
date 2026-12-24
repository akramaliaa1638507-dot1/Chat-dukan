import { retryDelaySeconds } from "../../../jobs/backoff.js";
import type { RetryPolicy } from "../../../jobs/backoff.js";
import type { CircuitBreaker } from "./circuit-breaker.js";
import type { AdapterRegistry } from "./registry.js";
import { AiProviderError } from "./types.js";
import type { AIProviderAdapter, ProviderKey } from "./types.js";

export interface RouteTarget {
  provider: ProviderKey;
  model: string;
}

/** Tries per target: the first call and up to two more, with the usual doubling wait (2 s, 4 s) plus jitter, and a provider's Retry-After when it is longer. */
export const DEFAULT_AI_RETRY: RetryPolicy = { maxAttempts: 3, baseSeconds: 2, capSeconds: 20 };

export interface RouteCallDeps {
  adapters: AdapterRegistry;
  breaker: CircuitBreaker;
  retry?: RetryPolicy;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export interface RouteCallResult<T> {
  result: T;
  routeUsed: "primary" | "fallback";
  target: RouteTarget;
  /** Calls made to providers over the whole route (a skipped open circuit is not a call). */
  attempts: number;
}

/** Both targets failed. The two causes are kept so the gateway can write them (reason and status only, never provider text). */
export class AiRouteError extends Error {
  override readonly name = "AiRouteError";
  constructor(
    readonly primary: AiProviderError,
    readonly fallback: AiProviderError | null,
    readonly attempts: number,
  ) {
    super(
      `ai route failed: primary ${primary.kind} ${primary.reason}${fallback ? `, fallback ${fallback.kind} ${fallback.reason}` : ""}`,
    );
  }
  /** The kind that decides what the caller does next: a permanent primary stays permanent. */
  get kind(): AiProviderError["kind"] {
    return (this.fallback ?? this.primary).kind;
  }
}

const key = (t: RouteTarget): string => `${t.provider}:${t.model}`;
const realSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Runs `op` on the primary target and, when that fails in a way another provider could cure, once on the fallback (docs/05 section 3.1 item 6).
 *   - per target: up to `retry.maxAttempts` calls; only a `transient` error is tried again, after a wait; `auth` and `permanent` stop the target at once;
 *   - an OPEN circuit is skipped without a call (reason `circuit_open`, transient), so a provider that is down costs no time;
 *   - a `permanent` error of the primary is thrown as it is and the fallback is NOT tried (the same request would fail the same way);
 *   - a `transient` or `auth` failure of the primary goes to the fallback when there is one and its provider has an adapter;
 *   - a target whose provider has no adapter (no key set) counts as an `auth` failure without a call.
 * The model name is the target's; the adapter never chooses one. Nothing here touches a database or a scope.
 */
export async function callWithFallback<T>(
  deps: RouteCallDeps,
  plan: { primary: RouteTarget; fallback: RouteTarget | null },
  op: (adapter: AIProviderAdapter, model: string) => Promise<T>,
): Promise<RouteCallResult<T>> {
  const policy = deps.retry ?? DEFAULT_AI_RETRY;
  const sleep = deps.sleep ?? realSleep;
  const random = deps.random ?? Math.random;
  let attempts = 0;

  async function run(target: RouteTarget): Promise<T> {
    const adapter = deps.adapters.get(target.provider);
    if (!adapter) throw new AiProviderError("auth", "auth", target.provider);
    for (let n = 1; ; n++) {
      if (!deps.breaker.allow(key(target)))
        throw new AiProviderError("transient", "circuit_open", target.provider);
      attempts += 1;
      try {
        const out = await op(adapter, target.model);
        deps.breaker.success(key(target));
        return out;
      } catch (err) {
        if (!(err instanceof AiProviderError)) throw err;
        if (err.kind !== "permanent") deps.breaker.failure(key(target));
        if (err.kind !== "transient" || n >= policy.maxAttempts) throw err;
        const wait = Math.max(retryDelaySeconds(policy, n, random), err.retryAfterSeconds ?? 0);
        await sleep(wait * 1000);
      }
    }
  }

  let primaryError: AiProviderError;
  try {
    return {
      result: await run(plan.primary),
      routeUsed: "primary",
      target: plan.primary,
      attempts,
    };
  } catch (err) {
    if (!(err instanceof AiProviderError)) throw err;
    primaryError = err;
  }
  if (primaryError.kind === "permanent" || !plan.fallback)
    throw new AiRouteError(primaryError, null, attempts);
  try {
    return {
      result: await run(plan.fallback),
      routeUsed: "fallback",
      target: plan.fallback,
      attempts,
    };
  } catch (err) {
    if (!(err instanceof AiProviderError)) throw err;
    throw new AiRouteError(primaryError, err, attempts);
  }
}
