import type { SmsSender } from "./send.js";

/** Twilio Messages API (phase 215, docs/21). NOT WIRED, never tried against a real account. */
export type TwilioSmsConfig = {
  accountSid: string;
  authToken: string;
  /** A Messaging Service SID (starts with MG), or a number or sender name. */
  sender: string;
};

export function createTwilioSmsSender(config: TwilioSmsConfig, fetchFn: typeof fetch = fetch): SmsSender {
  if (!/^AC[0-9a-fA-F]{32}$/.test(config.accountSid) || !config.authToken || !config.sender) {
    throw new Error("twilio_config_invalid");
  }
  const url = `https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}/Messages.json`;
  const authorization = `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString("base64")}`;
  const senderField = /^MG[0-9a-fA-F]{32}$/.test(config.sender) ? "MessagingServiceSid" : "From";

  return {
    async send(to, text) {
      // Errors carry a status code only: never the number, the text or the token.
      const response = await fetchFn(url, {
        method: "POST",
        headers: { authorization, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ To: to, Body: text, [senderField]: config.sender }).toString(),
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`twilio_http_${response.status}`);
    },
  };
}
