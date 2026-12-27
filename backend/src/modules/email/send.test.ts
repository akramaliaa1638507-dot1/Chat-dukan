import { describe, expect, it, vi } from "vitest";
import { createEmailSendHandler } from "./send.js";

const job = { direction: "out", channel_key: "email", content_type: "text", text: "Hello", delivery_status: "queued", external_message_id: null, recipient: "unverified:a@gmail.com" };

describe("email send", () => {
  it("sends from the shop address to the bare customer address", async () => {
    const send = vi.fn(async () => {});
    const repo = { load: vi.fn(async () => job), markSent: vi.fn(async () => true), markFailed: vi.fn(async () => true) };
    const q = { query: async () => ({ rows: [{ local_part: "shop1" }] }) };
    const ctx = { shopId: "s", event: { payload: { messageId: "m" } }, inTx: (f: (x: unknown) => unknown) => f(q) };
    await createEmailSendHandler({ repo: repo as never, sender: { send }, inboundDomain: "mail.example.com" })(ctx as never);
    expect(send).toHaveBeenCalledWith("a@gmail.com", expect.objectContaining({ from: "shop1@mail.example.com", text: "Hello" }));
    expect(repo.markSent).toHaveBeenCalled();
  });
});
