import { describe, expect, it } from "vitest";
import { needsTemplate, templateToRequest } from "./picker.js";

const KEY = "11111111-1111-4111-8111-111111111111";
const T = { id: "22222222-2222-4222-8222-222222222222", variables: 2 };
const NOW = new Date("2026-11-20T12:00:00Z");

describe("needsTemplate", () => {
  it("is true on WhatsApp once 24 hours passed since the customer's last message", () => {
    expect(needsTemplate("whatsapp", "2026-11-19T11:59:00Z", NOW)).toBe(true);
    expect(needsTemplate("whatsapp", "2026-11-19T12:01:00Z", NOW)).toBe(false);
  });
  it("is true when the customer never wrote, false on every other channel", () => {
    expect(needsTemplate("whatsapp", null, NOW)).toBe(true);
    expect(needsTemplate("web_chat", "2020-01-01T00:00:00Z", NOW)).toBe(false);
  });
});

describe("templateToRequest", () => {
  it("builds the body with trimmed values in order", () => {
    expect(templateToRequest(T, [" Ayesha ", "A-17"], KEY)).toEqual({
      ok: true,
      value: { template_id: T.id, params: ["Ayesha", "A-17"], idempotency_key: KEY },
    });
  });
  it("names the first wrong value, or the missing choice", () => {
    expect(templateToRequest(T, ["Ayesha", "  "], KEY)).toEqual({ ok: false, field: "param_1" });
    expect(templateToRequest(T, ["x".repeat(201), "b"], KEY)).toEqual({
      ok: false,
      field: "param_0",
    });
    expect(templateToRequest(null, [], KEY)).toEqual({ ok: false, field: "template" });
  });
  it("a template without placeholders needs no values", () => {
    expect(templateToRequest({ id: T.id, variables: 0 }, [], KEY)).toMatchObject({
      ok: true,
      value: { params: [] },
    });
  });
  it("ignores extra values", () => {
    expect(templateToRequest({ id: T.id, variables: 1 }, ["a", "b"], KEY)).toMatchObject({
      ok: true,
      value: { params: ["a"] },
    });
  });
});
