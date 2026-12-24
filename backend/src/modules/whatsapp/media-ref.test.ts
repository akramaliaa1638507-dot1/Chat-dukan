import { describe, expect, it } from "vitest";
import { SENDER, textMsg, waBody } from "./fixtures.js";
import { extractWhatsAppMedia } from "./media-ref.js";

const media = (id: string, type: string, mediaId: unknown) => ({
  from: SENDER,
  id,
  timestamp: "1768472100",
  type,
  [type]: { id: mediaId, mime_type: "x/y" },
});

describe("whatsapp media refs", () => {
  it("finds the file id of an image, audio, video and document by the message id", () => {
    const m = extractWhatsAppMedia(
      waBody([
        media("w1", "image", "111"),
        media("w2", "audio", "222"),
        media("w3", "video", "333"),
        media("w4", "document", "444"),
        textMsg("w5", "hi"),
      ]),
    );
    expect([...m.entries()]).toEqual([
      ["w1", { kind: "image", mediaId: "111" }],
      ["w2", { kind: "audio", mediaId: "222" }],
      ["w3", { kind: "video", mediaId: "333" }],
      ["w4", { kind: "document", mediaId: "444" }],
    ]);
  });
  it("ignores stickers, a missing or odd file id, and bodies that are not WhatsApp", () => {
    expect(
      extractWhatsAppMedia(
        waBody([
          media("w1", "sticker", "111"),
          media("w2", "image", undefined),
          media("w3", "image", "12/../3"),
          media("w4", "image", 55),
        ]),
      ).size,
    ).toBe(0);
    expect(extractWhatsAppMedia(null).size).toBe(0);
    expect(extractWhatsAppMedia({ object: "page" }).size).toBe(0);
    expect(extractWhatsAppMedia("text").size).toBe(0);
  });
});
