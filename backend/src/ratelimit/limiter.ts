import type { RateLimitStore } from "./store.js";

export interface Policy {
  /** Short stable name, part of the counter key. Never reuse a name for a different rule. */
  name: string;
  limit: number;
  windowMs: number;
  /**
   * What to do when the store itself fails. false (default): let the request through and report the
   * error (availability first). true: refuse (for rules that protect against abuse of expensive or
   * dangerous actions).
   */
  failClosed?: boolean;
}

export interface Decision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  /** Whole seconds to wait, at least 1 when not allowed. */
  retryAfterSec: number;
}

export interface LimiterOptions {
  now?: () => number;
  onStoreError?: (err: unknown, policy: Policy) => void;
}

/**
 * The one place that decides "allowed or not". HTTP middleware (middleware.ts) is a thin layer on top.
 * Background jobs, the AI gateway (per agent and per scope) and provider adapters call check() directly
 * with their own key, so every limit in the system uses the same counters and the same rules.
 */
export class RateLimiter {
  private readonly now: () => number;

  constructor(
    private readonly store: RateLimitStore,
    private readonly opts: LimiterOptions = {},
  ) {
    this.now = opts.now ?? Date.now;
  }

  /** Counts one request for `key` under `policy` and says whether it is allowed. */
  async check(policy: Policy, key: string): Promise<Decision> {
    const now = this.now();
    try {
      const r = await this.store.hit(`${policy.name}:${key}`, policy.windowMs, now);
      return decide(policy, r.count, r.resetAt, now);
    } catch (err) {
      return this.failure(policy, err, now);
    }
  }

  /** Same answer without counting. */
  async peek(policy: Policy, key: string): Promise<Decision> {
    const now = this.now();
    try {
      const r = await this.store.peek(`${policy.name}:${key}`, now);
      return r
        ? decide(policy, r.count, r.resetAt, now)
        : decide(policy, 0, now + policy.windowMs, now);
    } catch (err) {
      return this.failure(policy, err, now);
    }
  }

  private failure(policy: Policy, err: unknown, now: number): Decision {
    this.opts.onStoreError?.(err, policy);
    const resetAt = now + 1000;
    return policy.failClosed
      ? { allowed: false, limit: policy.limit, remaining: 0, resetAt, retryAfterSec: 1 }
      : { allowed: true, limit: policy.limit, remaining: policy.limit, resetAt, retryAfterSec: 0 };
  }
}

function decide(policy: Policy, count: number, resetAt: number, now: number): Decision {
  const allowed = count <= policy.limit;
  return {
    allowed,
    limit: policy.limit,
    remaining: Math.max(0, policy.limit - count),
    resetAt,
    retryAfterSec: allowed ? 0 : Math.max(1, Math.ceil((resetAt - now) / 1000)),
  };
}
