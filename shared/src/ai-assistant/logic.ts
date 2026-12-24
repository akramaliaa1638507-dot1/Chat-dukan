import type { AssistantMessage, AssistantThread } from "../schemas/ai-assistant.js";

/** How often a screen asks for the answer while it waits, and how long it keeps asking after the person's last message. */
export const ASSISTANT_POLL_MS = 3000;
export const ASSISTANT_GIVE_UP_MS = 3 * 60 * 1000;

/** True when the last message is the person's: an answer is still expected. */
export function waitingForAnswer(messages: readonly AssistantMessage[]): boolean {
  return messages.length > 0 && messages[messages.length - 1]?.role === "user";
}

/** The delay before the next poll, or false to stop: nothing is awaited, or the person's last message is older than the give up time. */
export function pollDelay(messages: readonly AssistantMessage[], nowMs: number): number | false {
  if (!waitingForAnswer(messages)) return false;
  const last = messages[messages.length - 1] as AssistantMessage;
  const sentAt = Date.parse(last.created_at);
  if (Number.isFinite(sentAt) && nowMs - sentAt > ASSISTANT_GIVE_UP_MS) return false;
  return ASSISTANT_POLL_MS;
}

/** True when a message is still unanswered after the give up time: the screen says it takes long instead of waiting for ever. */
export function answerIsLate(messages: readonly AssistantMessage[], nowMs: number): boolean {
  if (!waitingForAnswer(messages)) return false;
  const sentAt = Date.parse((messages[messages.length - 1] as AssistantMessage).created_at);
  return Number.isFinite(sentAt) && nowMs - sentAt > ASSISTANT_GIVE_UP_MS;
}

/** The number to ask after: the highest `seq` held (0 when none). Messages already held are never asked for again. */
export function lastSeq(messages: readonly AssistantMessage[]): number {
  return messages.reduce((n, m) => (m.seq > n ? m.seq : n), 0);
}

/** Adds the messages of a poll to the ones held: by `id`, in `seq` order, no duplicate. */
export function mergeMessages(
  held: readonly AssistantMessage[],
  incoming: readonly AssistantMessage[],
): AssistantMessage[] {
  const byId = new Map<string, AssistantMessage>();
  for (const m of held) byId.set(m.id, m);
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

/** The title to show for a thread: its own title, else the fallback (the screens give "New chat"). */
export function threadLabel(thread: Pick<AssistantThread, "title">, fallback: string): string {
  const t = thread.title?.trim();
  return t ? t : fallback;
}
