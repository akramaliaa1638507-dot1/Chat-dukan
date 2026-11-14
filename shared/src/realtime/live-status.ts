/**
 * Is the live channel of one shop connected right now? While it is, the inbox only needs a slow safety poll; while it is not, the
 * screens poll quickly as before (phase 19B). Plain module state, no React: the polling code reads it when it schedules the next ask.
 */
export const INBOX_REFRESH_MS = 15_000;
export const INBOX_LIVE_SAFETY_MS = 60_000;

const live = new Set<string>();

export const liveKey = (userId: string, shopId: string): string => `${userId}:${shopId}`;

export function setLive(key: string, value: boolean): void {
  if (value) live.add(key);
  else live.delete(key);
}

export function isLive(key: string): boolean {
  return live.has(key);
}

/** The delay before the next poll of an open inbox, conversation or thread. */
export function inboxRefreshMs(userId: string | null, shopId: string | null): number {
  if (userId === null || shopId === null) return INBOX_REFRESH_MS;
  return isLive(liveKey(userId, shopId)) ? INBOX_LIVE_SAFETY_MS : INBOX_REFRESH_MS;
}
