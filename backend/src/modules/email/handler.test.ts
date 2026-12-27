import { describe, expect, it, vi } from "vitest";
import { createEmailHandler } from "./handler.js";

const run = async (payload: unknown, accounts: { id: string }[]) => {
  const recordInbound = vi.fn(async () => ({ status: "stored" }));
  const ctx = { payload, shopId: "s", event: { id: "e" }, inTx: (f: (q: unknown) => unknown) => f({ query: async () => ({ rows: accounts }) }) };
  await createEmailHandler({ inbound: { recordInbound } as never })(ctx as never);
  return recordInbound;
};
const mail = { shopKey: "ali", identity: "unverified:a@gmail.com", text: "salam" };

describe("email inbound handler", () => {
  it("stores one message for a connected address", async () => {
    expect(await run(mail, [{ id: "a" }])).toHaveBeenCalledWith("s", expect.objectContaining({ channelKey: "email", externalId: mail.identity, externalMessageId: "email:e" }));
  });
  it("stores nothing for an ignored event or an unknown address", async () => {
    expect(await run({ ignored: true }, [{ id: "a" }])).not.toHaveBeenCalled();
    expect(await run(mail, [])).not.toHaveBeenCalled();
  });
});
