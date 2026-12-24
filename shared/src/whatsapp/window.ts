/**
 * The WhatsApp customer service window (phase 22A). A business may send free-form messages to a customer only for 24 hours after
 * the customer's LAST message to it; after that only an approved template is allowed. The time of the last customer message is
 * `conversations.last_inbound_at` (set by the trigger of migration 17). Meta's rule is verified when sending is built (phase 22B,
 * brief item 203): this file only does the arithmetic, so the server and the screens agree.
 */
export const WHATSAPP_WINDOW_HOURS = 24;
const WINDOW_MS = WHATSAPP_WINDOW_HOURS * 60 * 60 * 1000;

export interface WhatsAppWindow {
  /** True while a free-form message is allowed. */
  open: boolean;
  /** When the window closes (ISO time), or null when the customer never wrote. */
  closesAt: string | null;
}

export function whatsAppWindow(
  lastInboundAt: string | Date | null | undefined,
  now: Date = new Date(),
): WhatsAppWindow {
  if (lastInboundAt === null || lastInboundAt === undefined) return { open: false, closesAt: null };
  const last = lastInboundAt instanceof Date ? lastInboundAt.getTime() : Date.parse(lastInboundAt);
  if (!Number.isFinite(last)) return { open: false, closesAt: null };
  const closes = last + WINDOW_MS;
  return { open: now.getTime() < closes, closesAt: new Date(closes).toISOString() };
}
