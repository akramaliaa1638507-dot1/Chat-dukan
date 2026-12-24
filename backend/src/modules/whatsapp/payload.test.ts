import { describe, expect, it } from "vitest";
import { SENDER, textMsg, waBody } from "./fixtures.js";
import { extractWhatsApp } from "./payload.js";

describe("extractWhatsApp", () => {
  it("reads a text message with the sender's name and time", () => {
    const x = extractWhatsApp(waBody([textMsg("wamid.1", "salam")]));
    expect(x.phoneNumberIds).toEqual(["106540352242922"]);
    expect(x.messages).toEqual([
      {
        externalMessageId: "wamid.1",
        from: SENDER,
        contentType: "text",
        text: "salam",
        name: "Ayesha",
        sentAt: new Date(1768472100 * 1000),
      },
    ]);
  });

  it("gives a marker for media that is not downloaded yet, and keeps the caption", () => {
    const x = extractWhatsApp(
      waBody([
        { from: SENDER, id: "wamid.2", type: "image", image: { id: "m1", caption: "this one" } },
        { from: SENDER, id: "wamid.3", type: "audio", audio: { id: "m2" } },
        { from: SENDER, id: "wamid.4", type: "document", document: { id: "m3" } },
      ]),
    );
    expect(x.messages.map((m) => [m.contentType, m.text])).toEqual([
      ["image", "[image] this one"],
      ["audio", "[audio]"],
      ["document", "[document]"],
    ]);
  });

  it("reads a button or list choice as its title", () => {
    const x = extractWhatsApp(
      waBody([
        {
          from: SENDER,
          id: "wamid.5",
          type: "interactive",
          interactive: { type: "button_reply", button_reply: { id: "yes", title: "Yes" } },
        },
        {
          from: SENDER,
          id: "wamid.6",
          type: "interactive",
          interactive: { type: "list_reply", list_reply: { id: "l1", title: "Blue" } },
        },
        { from: SENDER, id: "wamid.7", type: "button", button: { text: "Confirm", payload: "x" } },
      ]),
    );
    expect(x.messages.map((m) => m.text)).toEqual(["Yes", "Blue", "Confirm"]);
  });

  it("stores other kinds as a marker and skips reactions and system notices", () => {
    const x = extractWhatsApp(
      waBody([
        { from: SENDER, id: "wamid.8", type: "location", location: { latitude: 1, longitude: 2 } },
        { from: SENDER, id: "wamid.9", type: "reaction", reaction: { emoji: "x" } },
        { from: SENDER, id: "wamid.10", type: "system", system: {} },
      ]),
    );
    expect(x.messages.map((m) => [m.contentType, m.text])).toEqual([["text", "[location]"]]);
    expect(x.hasMessages).toBe(true);
  });

  it("skips a message without an id, a sender or a type, or with a sender that is not a number", () => {
    const x = extractWhatsApp(
      waBody([
        { from: SENDER, type: "text", text: { body: "no id" } },
        { id: "wamid.11", type: "text", text: { body: "no sender" } },
        { from: "not-a-number", id: "wamid.12", type: "text", text: { body: "bad sender" } },
        { from: SENDER, id: "wamid.13", text: { body: "no type" } },
        { from: SENDER, id: "wamid.14", type: "text", text: {} },
      ]),
    );
    expect(x.messages).toEqual([]);
  });

  it("sees a status-only event and collects every distinct number", () => {
    const only = extractWhatsApp(
      waBody([], { statuses: [{ id: "wamid.1", status: "delivered" }] }),
    );
    expect(only).toMatchObject({ hasMessages: false, hasStatuses: true, messages: [] });
    const two = {
      object: "whatsapp_business_account",
      entry: [
        waBody([textMsg("wamid.a", "a")], { phoneId: "111" })["entry"],
        waBody([textMsg("wamid.b", "b")], { phoneId: "222" })["entry"],
      ].flat(),
    };
    expect(extractWhatsApp(two).phoneNumberIds.sort()).toEqual(["111", "222"]);
  });

  it("reads status reports of our messages, with a short failure code", () => {
    const x = extractWhatsApp(
      waBody([], {
        statuses: [
          { id: "wamid.1", status: "sent" },
          { id: "wamid.2", status: "delivered" },
          { id: "wamid.3", status: "read" },
          {
            id: "wamid.4",
            status: "failed",
            errors: [{ code: 131047, title: "Re-engagement message" }],
          },
          { id: "wamid.5", status: "failed" },
          { id: "wamid.6", status: "failed", errors: [{ code: "<script>" }] },
          { id: "wamid.7", status: "deleted" },
          { status: "sent" },
        ],
      }),
    );
    expect(x.statuses).toEqual([
      { externalMessageId: "wamid.1", status: "sent", reason: null },
      { externalMessageId: "wamid.2", status: "delivered", reason: null },
      { externalMessageId: "wamid.3", status: "read", reason: null },
      { externalMessageId: "wamid.4", status: "failed", reason: "meta_131047" },
      { externalMessageId: "wamid.5", status: "failed", reason: "meta_error" },
      { externalMessageId: "wamid.6", status: "failed", reason: "meta_error" },
    ]);
  });

  it("never throws on anything else", () => {
    for (const v of [
      null,
      undefined,
      5,
      "x",
      [],
      {},
      { object: "page" },
      { object: "whatsapp_business_account", entry: "x" },
      { object: "whatsapp_business_account", entry: [null, 1, { changes: [null, { value: 3 }] }] },
    ]) {
      expect(extractWhatsApp(v).messages).toEqual([]);
    }
  });
});
