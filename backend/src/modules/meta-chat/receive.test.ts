import { describe, expect, it } from "vitest";
import { storedMessageId } from "./handler.js";
import { createMetaProvider } from "./provider.js";

const raw = (object: string) => Buffer.from(JSON.stringify({ object, entry: [{ id: "PAGE", messaging: [] }] }));

describe("meta chat receive", () => {
  it("accepts only its own object and answers the handshake", async () => {
    const provider = createMetaProvider("messenger", { verifyToken: "v".repeat(16) });
    expect(provider.parse(raw("page"), {}).externalAccountId).toBe("PAGE");
    expect(() => provider.parse(raw("instagram"), {})).toThrow();
    expect(await provider.challenge?.({ "hub.mode": "subscribe", "hub.verify_token": "v".repeat(16), "hub.challenge": "42" }, { appSecrets: () => Promise.resolve([]) })).toEqual({ status: 200, body: "42" });
  });
  it("shortens a long message id", () => {
    expect(storedMessageId("m")).toBe("m");
    expect(storedMessageId("m".repeat(300))).toHaveLength(71);
  });
});
