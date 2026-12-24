import { describe, expect, it } from "vitest";
import type { AssistantMessage } from "../schemas/ai-assistant.js";
import {
  ASSISTANT_GIVE_UP_MS,
  ASSISTANT_POLL_MS,
  answerIsLate,
  lastSeq,
  mergeMessages,
  pollDelay,
  threadLabel,
  waitingForAnswer,
} from "./logic.js";

const T0 = Date.UTC(2026, 11, 1, 10, 0, 0);
const msg = (seq: number, role: "user" | "assistant", at = T0): AssistantMessage => ({
  id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
  thread_id: "00000000-0000-4000-8000-0000000000aa",
  seq,
  role,
  text: `m${seq}`,
  created_at: new Date(at).toISOString(),
});

describe("assistant logic", () => {
  it("waits for an answer only while the last message is the person's", () => {
    expect(waitingForAnswer([])).toBe(false);
    expect(waitingForAnswer([msg(1, "user")])).toBe(true);
    expect(waitingForAnswer([msg(1, "user"), msg(2, "assistant")])).toBe(false);
  });
  it("polls every 3 seconds while waiting, stops when answered and stops after 3 minutes", () => {
    expect(pollDelay([msg(1, "user")], T0 + 1000)).toBe(ASSISTANT_POLL_MS);
    expect(pollDelay([msg(1, "user"), msg(2, "assistant")], T0 + 1000)).toBe(false);
    expect(pollDelay([msg(1, "user")], T0 + ASSISTANT_GIVE_UP_MS + 1)).toBe(false);
    expect(pollDelay([], T0)).toBe(false);
  });
  it("says an answer is late only after the give up time", () => {
    expect(answerIsLate([msg(1, "user")], T0 + ASSISTANT_GIVE_UP_MS - 1)).toBe(false);
    expect(answerIsLate([msg(1, "user")], T0 + ASSISTANT_GIVE_UP_MS + 1)).toBe(true);
    expect(answerIsLate([msg(1, "user"), msg(2, "assistant")], T0 + ASSISTANT_GIVE_UP_MS * 2)).toBe(
      false,
    );
  });
  it("asks after the highest number held", () => {
    expect(lastSeq([])).toBe(0);
    expect(lastSeq([msg(3, "user"), msg(1, "user"), msg(2, "assistant")])).toBe(3);
  });
  it("merges by id in number order without duplicates", () => {
    const merged = mergeMessages(
      [msg(1, "user"), msg(2, "assistant")],
      [msg(2, "assistant"), msg(3, "user")],
    );
    expect(merged.map((m) => m.seq)).toEqual([1, 2, 3]);
  });
  it("labels a thread by its title, else the fallback", () => {
    expect(threadLabel({ title: " Sales " }, "New chat")).toBe("Sales");
    expect(threadLabel({ title: null }, "New chat")).toBe("New chat");
    expect(threadLabel({ title: "   " }, "New chat")).toBe("New chat");
  });
});
