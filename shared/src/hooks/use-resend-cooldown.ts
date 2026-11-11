import { useCallback, useEffect, useState } from "react";
import { secondsUntilResend } from "../auth/cooldown.js";

/** Counts the seconds before another email may be requested. Call `start()` right after sending one. */
export function useResendCooldown() {
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const secondsLeft = secondsUntilResend(sentAt, now);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [secondsLeft]);

  const start = useCallback(() => {
    const t = Date.now();
    setSentAt(t);
    setNow(t);
  }, []);

  return { secondsLeft, start };
}
