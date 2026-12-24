import { describe, expect, it } from "vitest";
import { extractTelegram } from "./payload.js";

const msg = (
  over: Record<string, unknown> = {},
  chat: Record<string, unknown> = { id: 555, type: "private" },
  from: Record<string, unknown> | null = {
    id: 555,
    is_bot: false,
    first_name: "Ali",
    last_name: "Khan",
    username: "ali_k",
  },
) => ({
  update_id: 900,
  message: { message_id: 7, date: 1_766_000_000, chat, ...(from ? { from } : {}), ...over },
});

describe("extractTelegram", () => {
  it("reads a private text message", () => {
    const x = extractTelegram(msg({ text: "hello" }));
    expect(x).toMatchObject({
      kind: "message",
      updateId: "900",
      message: {
        externalMessageId: "555:7",
        chatId: "555",
        contentType: "text",
        text: "hello",
        name: "Ali Khan",
        username: "ali_k",
      },
    });
    expect(x.kind === "message" && x.message.sentAt?.toISOString()).toBe(
      "2025-12-17T19:33:20.000Z",
    );
  });
  it("media become a marker, with the caption when there is one", () => {
    expect(extractTelegram(msg({ photo: [{ file_id: "x" }], caption: "my order" }))).toMatchObject({
      message: { contentType: "image", text: "[image] my order" },
    });
    expect(extractTelegram(msg({ voice: { file_id: "x" } }))).toMatchObject({
      message: { contentType: "audio", text: "[audio]" },
    });
    expect(extractTelegram(msg({ document: { file_id: "x" } }))).toMatchObject({
      message: { contentType: "document", text: "[document]" },
    });
    expect(extractTelegram(msg({ video_note: {} }))).toMatchObject({
      message: { contentType: "video", text: "[video]" },
    });
  });
  it("a sticker or a location is stored as a marker so the merchant sees something arrived", () => {
    expect(extractTelegram(msg({ sticker: { file_id: "x" } }))).toMatchObject({
      message: { contentType: "text", text: "[sticker]" },
    });
    expect(extractTelegram(msg({ location: { latitude: 1, longitude: 2 } }))).toMatchObject({
      message: { text: "[location]" },
    });
  });
  it("groups, channels, bots and other update types are ignored", () => {
    expect(extractTelegram(msg({ text: "x" }, { id: -100, type: "group" }))).toMatchObject({
      kind: "ignored",
      reason: "not_private",
    });
    expect(extractTelegram(msg({ text: "x" }, { id: -100, type: "supergroup" }))).toMatchObject({
      reason: "not_private",
    });
    expect(
      extractTelegram(msg({ text: "x" }, undefined, { id: 1, is_bot: true, first_name: "Bot" })),
    ).toMatchObject({ reason: "from_bot" });
    expect(extractTelegram({ update_id: 5, edited_message: {} })).toMatchObject({
      kind: "ignored",
      updateId: "5",
      reason: "not_a_message",
    });
    expect(extractTelegram({ update_id: 6, callback_query: {} })).toMatchObject({
      reason: "not_a_message",
    });
    expect(extractTelegram(msg({}))).toMatchObject({ reason: "no_content" });
  });
  it("a body that is not an update is bad_shape and never throws", () => {
    for (const b of [
      null,
      undefined,
      1,
      "x",
      [],
      {},
      { update_id: "1" },
      { update_id: -1 },
      { update_id: 1.5 },
      { update_id: 1, message: { chat: { id: 1, type: "private" } } },
    ]) {
      const x = extractTelegram(b);
      expect(x.kind, JSON.stringify(b)).toBe("ignored");
    }
  });
  it("long text is cut at 4096, a bad username is dropped, a silly date is null", () => {
    const x = extractTelegram(
      msg({ text: "a".repeat(5000), date: 99_999_999_999 }, undefined, {
        id: 1,
        is_bot: false,
        first_name: "A",
        username: "bad name!",
      }),
    );
    expect(x.kind === "message" && x.message.text.length).toBe(4096);
    expect(x).toMatchObject({ message: { username: null, sentAt: null } });
  });
  it("a missing sender is allowed (name null)", () => {
    expect(extractTelegram(msg({ text: "hi" }, undefined, null))).toMatchObject({
      kind: "message",
      message: { name: null, username: null },
    });
  });
});
