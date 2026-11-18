/**
 * Counter storage for rate limits. The interface is async so a shared store (Redis) can replace the
 * in-memory one later WITHOUT touching any caller (docs/03 section 7 item 4: Redis only when
 * measurements show it is needed). Times are milliseconds since the epoch and are passed in, so tests
 * need no real clock.
 */
export interface HitResult {
  /** Requests counted in the current window, including this one for hit(). */
  count: number;
  /** When the current window ends. */
  resetAt: number;
}

export interface RateLimitStore {
  /** Counts one request. Starts a new window when the old one has ended. */
  hit(key: string, windowMs: number, now: number): Promise<HitResult>;
  /** Reads the current window without counting. Null when there is none. */
  peek(key: string, now: number): Promise<HitResult | null>;
}

/**
 * Fixed-window counters in this process's memory. Limits of this store hold per API instance, not across
 * instances: with N instances an attacker may get up to N times the limit. That is accepted for the
 * start (brief 1: no new infrastructure without a reason) and listed as an open item.
 * Memory is bounded: at `maxKeys`, expired windows are dropped first, then the oldest keys.
 */
export class MemoryRateLimitStore implements RateLimitStore {
  private readonly map = new Map<string, HitResult>();

  constructor(private readonly maxKeys = 100_000) {}

  hit(key: string, windowMs: number, now: number): Promise<HitResult> {
    const old = this.map.get(key);
    const entry: HitResult =
      old && old.resetAt > now
        ? { count: old.count + 1, resetAt: old.resetAt }
        : { count: 1, resetAt: now + windowMs };
    this.map.delete(key); // re-insert so the oldest keys come first when we must evict
    this.map.set(key, entry);
    if (this.map.size > this.maxKeys) this.shrink(now);
    return Promise.resolve({ ...entry });
  }

  peek(key: string, now: number): Promise<HitResult | null> {
    const e = this.map.get(key);
    return Promise.resolve(e && e.resetAt > now ? { ...e } : null);
  }

  get size(): number {
    return this.map.size;
  }

  private shrink(now: number): void {
    for (const [k, v] of this.map) if (v.resetAt <= now) this.map.delete(k);
    while (this.map.size > this.maxKeys) {
      const oldest = this.map.keys().next();
      if (oldest.done) break;
      this.map.delete(oldest.value);
    }
  }
}
