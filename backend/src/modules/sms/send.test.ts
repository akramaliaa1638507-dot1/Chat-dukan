import { describe, expect, it, vi } from "vitest";
import { sendOrderSms, type SmsRequest } from "./send.js";

const req: SmsRequest = { settings: { enabled: true, language: "en", approvedAt: new Date() }, consented: true, phone: "+923001234567", shopName: "Ali", orderRef: "A1", event: "accepted" };
const store = (claimed: boolean) => ({ claim: vi.fn(async () => claimed), finish: vi.fn(async () => {}) });

describe("order sms", () => {
  it("sends once", async () => {
    const send = vi.fn(async () => {});
    expect(await sendOrderSms(req, store(true), { send })).toBe("sent");
    expect(await sendOrderSms(req, store(false), { send })).toBe("skipped");
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("needs approval and consent", async () => {
    const send = vi.fn(async () => {});
    expect(await sendOrderSms({ ...req, consented: false }, store(true), { send })).toBe("skipped");
    expect(await sendOrderSms({ ...req, settings: { ...req.settings!, approvedAt: null } }, store(true), { send })).toBe("skipped");
    expect(send).not.toHaveBeenCalled();
  });
});
