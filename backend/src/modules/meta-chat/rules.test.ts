import { describe, expect, it } from "vitest";
import { canReply, parseMetaPayload } from "./rules.js";

const body = (message: object, object = "page") => ({ object, entry: [{ id: "PAGE", messaging: [{ sender: { id: "USER" }, recipient: { id: "PAGE" }, timestamp: 5, message }] }] });

describe("meta chat rules", () => {
  it("reads a text from both channels", () => {
    expect(parseMetaPayload(body({ mid: "m1", text: " hi " }))).toEqual([{ channel: "messenger", accountId: "PAGE", senderId: "USER", messageId: "m1", text: "hi", sentAtMs: 5 }]);
    expect(parseMetaPayload(body({ mid: "m1", text: "hi" }, "instagram"))[0]?.channel).toBe("instagram");
  });
  it("skips echoes, attachments and unknown bodies", () => {
    expect(parseMetaPayload(body({ mid: "m1", text: "hi", is_echo: true }))).toEqual([]);
    expect(parseMetaPayload(body({ mid: "m1", attachments: [] }))).toEqual([]);
    expect(parseMetaPayload(null)).toEqual([]);
  });
  it("keeps the 24 hour window", () => {
    expect(canReply(0, 24 * 60 * 60_000 - 1)).toBe(true);
    expect(canReply(0, 24 * 60 * 60_000)).toBe(false);
    expect(canReply(null, 1)).toBe(false);
  });
});
