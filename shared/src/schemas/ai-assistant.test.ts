import { describe, expect, it } from "vitest";
import {
  ASSISTANT_LIMITS,
  createAssistantThreadRequestSchema,
  listAssistantMessagesQuerySchema,
  sendAssistantMessageRequestSchema,
  updateAssistantThreadRequestSchema,
} from "./ai-assistant.js";

const KEY = "11111111-1111-4111-8111-111111111111";

describe("assistant schemas", () => {
  it("a message needs text, a key and nothing else (no shop id, no user id, no role, no thread id from the body)", () => {
    expect(
      sendAssistantMessageRequestSchema.safeParse({ text: " hello ", idempotency_key: KEY })
        .success,
    ).toBe(true);
    expect(
      sendAssistantMessageRequestSchema.parse({ text: " hello ", idempotency_key: KEY }).text,
    ).toBe("hello");
    for (const extra of [
      { shop_id: KEY },
      { user_id: KEY },
      { role: "assistant" },
      { thread_id: KEY },
      { run_id: KEY },
    ]) {
      expect(
        sendAssistantMessageRequestSchema.safeParse({ text: "hi", idempotency_key: KEY, ...extra })
          .success,
      ).toBe(false);
    }
  });
  it("refuses empty text, text over 4000 characters and a key that is not a uuid", () => {
    expect(
      sendAssistantMessageRequestSchema.safeParse({ text: "   ", idempotency_key: KEY }).success,
    ).toBe(false);
    expect(
      sendAssistantMessageRequestSchema.safeParse({
        text: "a".repeat(ASSISTANT_LIMITS.maxTextLength),
        idempotency_key: KEY,
      }).success,
    ).toBe(true);
    expect(
      sendAssistantMessageRequestSchema.safeParse({
        text: "a".repeat(ASSISTANT_LIMITS.maxTextLength + 1),
        idempotency_key: KEY,
      }).success,
    ).toBe(false);
    expect(
      sendAssistantMessageRequestSchema.safeParse({ text: "hi", idempotency_key: "k1" }).success,
    ).toBe(false);
    expect(sendAssistantMessageRequestSchema.safeParse({ text: "hi" }).success).toBe(false);
  });
  it("a thread is created with an optional title only, and updated in title or status only", () => {
    expect(createAssistantThreadRequestSchema.safeParse({}).success).toBe(true);
    expect(createAssistantThreadRequestSchema.safeParse({ title: "Weekly sales" }).success).toBe(
      true,
    );
    expect(createAssistantThreadRequestSchema.safeParse({ title: "" }).success).toBe(false);
    expect(createAssistantThreadRequestSchema.safeParse({ title: "x".repeat(121) }).success).toBe(
      false,
    );
    expect(createAssistantThreadRequestSchema.safeParse({ agent_id: KEY }).success).toBe(false);
    expect(createAssistantThreadRequestSchema.safeParse({ user_id: KEY }).success).toBe(false);
    expect(updateAssistantThreadRequestSchema.safeParse({}).success).toBe(false);
    expect(updateAssistantThreadRequestSchema.safeParse({ title: null }).success).toBe(true);
    expect(updateAssistantThreadRequestSchema.safeParse({ status: "archived" }).success).toBe(true);
    expect(updateAssistantThreadRequestSchema.safeParse({ status: "deleted" }).success).toBe(false);
    expect(
      updateAssistantThreadRequestSchema.safeParse({ user_id: KEY, status: "open" }).success,
    ).toBe(false);
  });
  it("the message list starts at 0, takes 50 by default and stops at 100", () => {
    expect(listAssistantMessagesQuerySchema.parse({})).toEqual({ after_seq: 0, limit: 50 });
    expect(listAssistantMessagesQuerySchema.parse({ after_seq: "3", limit: "10" })).toEqual({
      after_seq: 3,
      limit: 10,
    });
    expect(listAssistantMessagesQuerySchema.safeParse({ limit: "101" }).success).toBe(false);
    expect(listAssistantMessagesQuerySchema.safeParse({ limit: "0" }).success).toBe(false);
    expect(listAssistantMessagesQuerySchema.safeParse({ after_seq: "-1" }).success).toBe(false);
    expect(listAssistantMessagesQuerySchema.safeParse({ thread: KEY }).success).toBe(false);
  });
});
