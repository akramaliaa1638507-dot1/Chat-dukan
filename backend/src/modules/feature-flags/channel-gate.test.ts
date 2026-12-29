import { describe, expect, it } from "vitest";
import { createChannelGate, gatedHandler } from "./channel-gate.js";

describe("channel gate", () => {
  it("asks the channel's flag with the shop and its country", async () => {
    const asked: unknown[] = [];
    const gate = createChannelGate({
      tx: { inJobTx: ((_s: string | null, fn: (q: unknown) => unknown) => Promise.resolve(fn({ query: () => Promise.resolve({ rows: [{ country: "PK" }] }) }))) as never },
      flags: { isEnabled: (key, ctx) => (asked.push([key, ctx]), Promise.resolve(false)) },
    });
    expect(await gate.isOn("s1", "web_chat")).toEqual(false);
    expect(asked).toEqual([["channel.web_chat.enabled", { shopId: "s1", country: "PK" }]]);
  });
});

describe("gated handler", () => {
  it("runs the job only while the switch is on", async () => {
    let ran = 0;
    const ctx = { shopId: "s1", logger: { info: () => undefined } } as never;
    const handler = () => Promise.resolve(void (ran += 1));
    await gatedHandler({ isOn: () => Promise.resolve(false) }, "shopify", handler)(ctx);
    expect(ran).toEqual(0);
    await gatedHandler({ isOn: () => Promise.resolve(true) }, "shopify", handler)(ctx);
    expect(ran).toEqual(1);
  });
});
