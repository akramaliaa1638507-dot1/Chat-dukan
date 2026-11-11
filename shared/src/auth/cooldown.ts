/** How long the app makes the user wait before asking for another email. The server has its own, stricter limit. */
export const RESEND_COOLDOWN_SECONDS = 60;

/** Seconds still to wait (0 means the user may resend now). Time is passed in so this is easy to test. */
export function secondsUntilResend(
  lastSentAtMs: number | null,
  nowMs: number,
  cooldownSeconds: number = RESEND_COOLDOWN_SECONDS,
): number {
  if (lastSentAtMs === null) return 0;
  const left = Math.ceil((lastSentAtMs + cooldownSeconds * 1000 - nowMs) / 1000);
  if (left <= 0) return 0;
  // A clock that went backwards must not lock the button for longer than the cooldown.
  return Math.min(left, cooldownSeconds);
}
