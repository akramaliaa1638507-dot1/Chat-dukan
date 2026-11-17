/** Retry timing for rows of the outbox and the webhook inbox. The row owns its attempts (migration 16 header). */
export interface RetryPolicy {
  /** The attempt number at which the row goes dead instead of failed. Between 1 and the claim maximum. */
  maxAttempts: number;
  /** Seconds before the second attempt; doubles after that. */
  baseSeconds: number;
  /** The wait never grows beyond this. */
  capSeconds: number;
}

/** Used by an event type that gives no policy of its own: 8 attempts, 15 s doubling up to 1 hour (about 2 hours in total). */
export const DEFAULT_RETRY: RetryPolicy = { maxAttempts: 8, baseSeconds: 15, capSeconds: 3600 };

/** The claim function refuses a maximum above this (see migration 16): a policy must stay at or below it. */
export const MAX_ATTEMPTS_LIMIT = 50;

export function assertRetryPolicy(p: RetryPolicy, label: string): void {
  if (!Number.isInteger(p.maxAttempts) || p.maxAttempts < 1 || p.maxAttempts > MAX_ATTEMPTS_LIMIT)
    throw new Error(`${label}: maxAttempts must be a whole number from 1 to ${MAX_ATTEMPTS_LIMIT}`);
  if (!Number.isInteger(p.baseSeconds) || p.baseSeconds < 1 || p.baseSeconds > 86_400)
    throw new Error(`${label}: baseSeconds must be a whole number from 1 to 86400`);
  if (!Number.isInteger(p.capSeconds) || p.capSeconds < p.baseSeconds || p.capSeconds > 86_400)
    throw new Error(`${label}: capSeconds must be from baseSeconds to 86400`);
}

/**
 * Seconds to wait before attempt number `attempts + 1`: base, 2 x base, 4 x base ... up to the cap, plus up to 20% random jitter so a
 * batch of failures does not come back all at once. Never more than a day (the database refuses more). `random` is injectable for tests.
 */
export function retryDelaySeconds(
  policy: RetryPolicy,
  attempts: number,
  random: () => number = Math.random,
): number {
  const exp = Math.min(policy.capSeconds, policy.baseSeconds * 2 ** Math.max(0, attempts - 1));
  return Math.min(86_400, Math.round(exp * (1 + 0.2 * random())));
}
