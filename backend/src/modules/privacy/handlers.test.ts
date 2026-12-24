import { describe, expect, it } from "vitest";
import { PrivacyHandlerError, PrivacyHandlerRegistry } from "./handlers.js";
import type { PrivacyHandler } from "./handlers.js";
import { consentHandler, privacyHandlers, webhookEventsHandler } from "./index.js";

const ok = (over: Partial<PrivacyHandler> = {}): PrivacyHandler => ({
  id: "consent",
  tables: ["public.consent_records"],
  export: () => Promise.resolve([]),
  ...over,
});

describe("PrivacyHandlerRegistry", () => {
  it("registers a handler named in the data map, in order", () => {
    const r = new PrivacyHandlerRegistry();
    r.register(ok());
    expect(r.list().map((h) => h.id)).toEqual(["consent"]);
  });

  const bad: [string, Partial<PrivacyHandler>][] = [
    ["a bad id", { id: "Bad Id" }],
    ["no tables", { tables: [] }],
    ["a table that is not in the data map", { tables: ["public.nothing"] }],
    ["a table the data map gives to another handler", { id: "messages" }],
  ];
  for (const [name, over] of bad) {
    it(`refuses ${name}`, () => {
      expect(() => new PrivacyHandlerRegistry().register(ok(over))).toThrow(PrivacyHandlerError);
    });
  }

  it("refuses the same id twice", () => {
    const r = new PrivacyHandlerRegistry();
    r.register(ok());
    expect(() => r.register(ok())).toThrow(PrivacyHandlerError);
  });
});

describe("the real registry", () => {
  it("has the consent export (erases nothing), the webhook events handler (blanks payloads) and, from phase 19, media, conversations and customers in that order", () => {
    // Order matters: media is found through the messages, the messages go before the customer is anonymized.
    expect(privacyHandlers.list().map((h) => h.id)).toEqual([
      "consent",
      "webhook_events",
      "message_media",
      "conversations",
      "orders",
      "payments",
      "refunds",
      "deliveries",
      "ai_recommendations",
      "ai_notes",
      "followup_tasks",
      "customers",
    ]);
    expect(consentHandler.erase).toBeUndefined();
    expect(typeof webhookEventsHandler.erase).toBe("function");
  });
});
