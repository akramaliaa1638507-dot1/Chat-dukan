/**
 * A circuit breaker per key (the gateway uses "<provider>:<model>"), phase 24A. A key that fails `threshold` times within `windowMs` is OPEN for `openMs`:
 * calls to it are not even tried (so a provider that is down is not hammered and the fallback starts at once). After that ONE call is let through
 * (half open): a success closes it, a failure opens it again for another `openMs`. State is in memory, per process (API and worker each have their
 * own): this is a protection against a burst, not a source of truth. `now` is injectable for tests.
 */
export interface BreakerOptions {
  threshold?: number;
  windowMs?: number;
  openMs?: number;
  now?: () => number;
}

interface State {
  failures: number[];
  openedAt: number | null;
  probing: boolean;
}

export interface CircuitBreaker {
  /** False when the key is open (or half open with a probe already running). The caller must then skip it. */
  allow(key: string): boolean;
  success(key: string): void;
  failure(key: string): void;
  state(key: string): "closed" | "open" | "half_open";
}

export function createCircuitBreaker(opts: BreakerOptions = {}): CircuitBreaker {
  const threshold = opts.threshold ?? 5;
  const windowMs = opts.windowMs ?? 60_000;
  const openMs = opts.openMs ?? 30_000;
  const now = opts.now ?? (() => Date.now());
  const states = new Map<string, State>();
  const get = (key: string): State => {
    let s = states.get(key);
    if (!s) {
      s = { failures: [], openedAt: null, probing: false };
      states.set(key, s);
    }
    return s;
  };

  return {
    allow(key) {
      const s = get(key);
      if (s.openedAt === null) return true;
      if (now() - s.openedAt < openMs) return false;
      if (s.probing) return false;
      s.probing = true;
      return true;
    },
    success(key) {
      states.delete(key);
    },
    failure(key) {
      const s = get(key);
      const t = now();
      if (s.probing || s.openedAt !== null) {
        s.openedAt = t;
        s.probing = false;
        return;
      }
      s.failures = s.failures.filter((x) => t - x < windowMs);
      s.failures.push(t);
      if (s.failures.length >= threshold) {
        s.openedAt = t;
        s.failures = [];
      }
    },
    state(key) {
      const s = states.get(key);
      if (!s || s.openedAt === null) return "closed";
      return now() - s.openedAt < openMs ? "open" : "half_open";
    },
  };
}
