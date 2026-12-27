import { describe, expect, it, vi } from "vitest";
import { createTwilioSmsSender } from "./twilio.js";

const config = { accountSid: `AC${"a".repeat(32)}`, authToken: "secret", sender: "ChatDukan" };
const answer = (status: number) => vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response("{}", { status }));

describe("twilio sms", () => {
  it("posts the message", async () => {
    const fetchFn = answer(201);
    await createTwilioSmsSender(config, fetchFn).send("+923001234567", "hello");
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}/Messages.json`);
    expect(Object.fromEntries(new URLSearchParams(init?.body as string))).toEqual({ To: "+923001234567", Body: "hello", From: "ChatDukan" });
  });
  it("uses a messaging service", async () => {
    const fetchFn = answer(201);
    await createTwilioSmsSender({ ...config, sender: `MG${"b".repeat(32)}` }, fetchFn).send("+923001234567", "hi");
    expect(fetchFn.mock.calls[0]![1]?.body).toContain("MessagingServiceSid=MG");
  });
  it("fails without leaking details", async () => {
    await expect(createTwilioSmsSender(config, answer(401)).send("+923001234567", "hi")).rejects.toThrow(/^twilio_http_401$/);
  });
  it("refuses a bad config", () => {
    expect(() => createTwilioSmsSender({ ...config, accountSid: "x" })).toThrow("twilio_config_invalid");
  });
});
