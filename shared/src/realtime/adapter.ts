import { z } from "zod";

/**
 * Live signals for the inbox (phase 20). The database sends one small signal on the channel `shop:<shop id>:inbox` when a message is
 * stored or a conversation or customer changes (migration 18). A signal says WHAT changed (a kind and an id), never the content: the
 * screens ask the API again, so every permission and privacy rule of the API still applies. A signal is a hint, never the data.
 * Web and mobile each connect this to Supabase Realtime (`frontend/lib/realtime.ts`, `mobile/src/realtime.ts`).
 */
export type RealtimeStatus = "live" | "down";

export interface RealtimeAdapter {
  /**
   * Listen to the signals of one channel. Calls `onStatus("live")` once connected and `onStatus("down")` when the connection is lost
   * or refused (the adapter reconnects by itself). Returns a function that stops listening. Never throws.
   */
  subscribe(
    topic: string,
    handlers: { onSignal: (payload: unknown) => void; onStatus: (status: RealtimeStatus) => void },
  ): () => void;
}

export const inboxTopic = (shopId: string): string => `shop:${shopId}:inbox`;

export const INBOX_SIGNAL_KINDS = ["message", "conversation", "customer"] as const;
export const InboxSignalSchema = z.object({
  kind: z.enum(INBOX_SIGNAL_KINDS),
  id: z.string().uuid(),
});
export type InboxSignal = z.infer<typeof InboxSignalSchema>;

/** Which lists to ask for again. */
export type SignalTarget = "conversations" | "customers";

/**
 * A message or a conversation change touches the inbox. A customer change touches the customer lists AND the inbox (names show in
 * both). A signal that does not look right is not trusted and not ignored: everything is asked for again (cheap and safe).
 */
export function targetsOf(payload: unknown): SignalTarget[] {
  const parsed = InboxSignalSchema.safeParse(payload);
  if (!parsed.success) return ["conversations", "customers"];
  return parsed.data.kind === "customer" ? ["customers", "conversations"] : ["conversations"];
}
