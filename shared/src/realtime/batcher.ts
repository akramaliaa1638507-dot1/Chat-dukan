import { targetsOf } from "./adapter.js";
import type { SignalTarget } from "./adapter.js";

/** A new customer message sends two signals (the message, then the conversation counters). Waiting a moment turns them into one request. */
export const SIGNAL_DELAY_MS = 300;

export interface SignalBatcher {
  push(payload: unknown): void;
  /** Ask for everything now (after a reconnect: signals may have been missed). */
  flushAll(): void;
  cancel(): void;
}

/** Collects the targets of the signals that arrive within `delayMs` and calls `flush` once with the union. */
export function createSignalBatcher(
  delayMs: number,
  flush: (targets: ReadonlySet<SignalTarget>) => void,
): SignalBatcher {
  let pending = new Set<SignalTarget>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const run = () => {
    timer = null;
    const targets = pending;
    pending = new Set();
    if (targets.size > 0) flush(targets);
  };

  return {
    push(payload) {
      for (const t of targetsOf(payload)) pending.add(t);
      if (timer === null) timer = setTimeout(run, delayMs);
    },
    flushAll() {
      pending.add("conversations");
      pending.add("customers");
      if (timer !== null) clearTimeout(timer);
      run();
    },
    cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      pending = new Set();
    },
  };
}
