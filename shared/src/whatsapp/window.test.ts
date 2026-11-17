import { describe, expect, it } from "vitest";
import { WHATSAPP_WINDOW_HOURS, whatsAppWindow } from "./window.js";

const T = new Date("2026-11-17T10:00:00.000Z");

describe("whatsAppWindow", () => {
  it("is 24 hours", () => expect(WHATSAPP_WINDOW_HOURS).toBe(24));

  it("is closed when the customer never wrote", () => {
    expect(whatsAppWindow(null, T)).toEqual({ open: false, closesAt: null });
    expect(whatsAppWindow(undefined, T)).toEqual({ open: false, closesAt: null });
  });

  it("is open just before 24 hours and closed at exactly 24 hours", () => {
    const last = new Date("2026-11-16T10:00:00.000Z");
    expect(whatsAppWindow(last, new Date("2026-11-17T09:59:59.999Z")).open).toBe(true);
    expect(whatsAppWindow(last, T)).toEqual({ open: false, closesAt: "2026-11-17T10:00:00.000Z" });
  });

  it("accepts an ISO string", () => {
    expect(whatsAppWindow("2026-11-17T08:00:00.000Z", T)).toEqual({
      open: true,
      closesAt: "2026-11-18T08:00:00.000Z",
    });
  });

  it("an unreadable time is closed", () => {
    expect(whatsAppWindow("not a date", T)).toEqual({ open: false, closesAt: null });
  });
});
