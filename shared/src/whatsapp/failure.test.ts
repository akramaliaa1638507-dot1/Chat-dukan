import { describe, expect, it } from "vitest";
import { failedReasonText, suggestsTemplate } from "./failure.js";

describe("failedReasonText", () => {
  it("maps every reason the worker writes to its own sentence key", () => {
    for (const r of [
      "window_closed",
      "not_connected",
      "no_credential",
      "rejected",
      "template_not_approved",
      "unsupported_content",
    ]) {
      expect(failedReasonText(r)).toEqual({ key: `conversations.failed.${r}`, values: {} });
    }
  });

  it("treats Meta's window error like our own window_closed", () => {
    expect(failedReasonText("meta_131047").key).toBe("conversations.failed.window_closed");
    expect(suggestsTemplate("meta_131047")).toBe(true);
    expect(suggestsTemplate("window_closed")).toBe(true);
    expect(suggestsTemplate("rejected")).toBe(false);
  });

  it("shows only the digits of another Meta error, and a plain sentence for an unreadable one", () => {
    expect(failedReasonText("meta_131026")).toEqual({
      key: "conversations.failed.meta",
      values: { code: "131026" },
    });
    expect(failedReasonText("meta_error").key).toBe("conversations.failed.meta_unknown");
  });

  it("never builds a key from text it does not know", () => {
    for (const r of [
      null,
      undefined,
      "",
      "meta_",
      "meta_12x",
      "../../etc",
      "window_closed ",
      "META_1",
    ])
      expect(failedReasonText(r).key).toBe("conversations.failed.unknown");
  });
});

describe("sentences exist in both languages", () => {
  const get = (obj: unknown, path: string) =>
    path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);
  it("every key failedReasonText can return has a string in English and Urdu", async () => {
    const { en } = await import("../i18n/resources/en.js");
    const { ur } = await import("../i18n/resources/ur.js");
    const reasons = [
      "window_closed",
      "not_connected",
      "no_credential",
      "rejected",
      "template_not_approved",
      "unsupported_content",
      "meta_131047",
      "meta_131026",
      "meta_error",
      "something_else",
      null,
    ];
    for (const r of reasons) {
      const { key } = failedReasonText(r);
      expect(typeof get(en, key), `en ${key}`).toBe("string");
      expect(typeof get(ur, key), `ur ${key}`).toBe("string");
    }
  });
  it("knows the Telegram reasons and does not mix them with the WhatsApp ones", () => {
    for (const r of [
      "bot_blocked",
      "chat_not_found",
      "bad_token",
      "telegram_not_connected",
      "telegram_no_credential",
      "telegram_rejected",
    ]) {
      expect(failedReasonText(r)).toEqual({ key: `conversations.failed.${r}`, values: {} });
      expect(suggestsTemplate(r)).toBe(false);
    }
  });
});
