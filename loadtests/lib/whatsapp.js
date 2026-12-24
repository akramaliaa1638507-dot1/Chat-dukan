import crypto from "k6/crypto";
import http from "k6/http";
import { check } from "k6";

// Phase 150: builds and signs a WhatsApp Cloud API webhook body the way backend/src/modules/whatsapp/provider.ts reads it:
// header x-hub-signature-256 = "sha256=" + HMAC-SHA256 of the EXACT body bytes, in hex, with the app secret (the server's WEBHOOK_SECRET_WHATSAPP).
export function messageBody({ phoneNumberId, sender, messageId, text }) {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "LOADTEST-WABA",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "15550000000", phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: "Load test" }, wa_id: sender }],
              messages: [
                {
                  from: sender,
                  id: messageId,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: "text",
                  text: { body: text },
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

export function postWebhook(baseUrl, secret, body, tags) {
  const signature = "sha256=" + crypto.hmac("sha256", secret, body, "hex");
  const res = http.post(`${baseUrl}/webhooks/whatsapp`, body, {
    headers: { "Content-Type": "application/json", "x-hub-signature-256": signature },
    tags,
  });
  check(res, {
    "answered 200": (r) => r.status === 200,
    "body says received": (r) => r.status === 200 && r.json("received") === true,
  });
  return res;
}
