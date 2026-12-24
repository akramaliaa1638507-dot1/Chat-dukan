/**
 * How a handler says what went wrong (docs/02 sections 5 and 6). Anything else that is thrown counts as transient: the row is
 * tried again with backoff until its attempts run out, then it is dead and shows in the dead-letter list.
 */

/** Will never work, whatever the delay (bad data, a rule that forbids it). The row goes straight to dead. */
export class PermanentJobError extends Error {
  override readonly name = "PermanentJobError";
}

/** Try again, optionally not before `retryAfterSeconds` (for example a provider that said "slow down"). */
export class RetryLaterError extends Error {
  override readonly name = "RetryLaterError";
  constructor(
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

const MAX_LENGTH = 300;

/**
 * The text stored in `last_error` of a row and written to the log. Handlers must not put personal data in an error message, and this
 * is the safety net: long digit runs (phone numbers, card numbers) and e-mail addresses are replaced, and the length is capped.
 * The stack is never stored.
 */
export function safeErrorMessage(err: unknown): string {
  const name = err instanceof Error ? err.name : "Error";
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "non-error value was thrown";
  const cleaned = raw
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[email]")
    .replace(/\+?\d[\d\s().-]{5,}\d/g, "[number]")
    .replace(/\s+/g, " ")
    .trim();
  return `${name}: ${cleaned}`.slice(0, MAX_LENGTH);
}
