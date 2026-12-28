import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createPaddleProvider } from "./paddle.js";
import { createBillingWebhookService } from "./webhook.js";

const SECRET = "test_secret_of_32_characters_xx";
const NOW = 1_800_000_000_000;
const SHOP = "33333333-3333-4333-8333-333333333333";
const sign = (raw: string, ts = NOW / 1000) => `ts=${ts};h1=${createHmac("sha256", SECRET).update(`${ts}:${raw}`).digest("hex")}`;
const body = (data: object) => JSON.stringify({ event_id: "evt_1", event_type: "subscription.updated", occurred_at: "2027-01-10T00:00:00Z", data });
const data = { id: "sub_1", status: "past_due", custom_data: { shop_id: SHOP }, items: [{ price: { id: "pri_1" } }], current_billing_period: { starts_at: "2027-01-01T00:00:00Z", ends_at: "2027-02-01T00:00:00Z" } };

describe("paddle adapter", () => {
  const p = createPaddleProvider([SECRET]);
  it("accepts a good signature and refuses a changed body or an old one", () => {
    const raw = body(data);
    expect(p.verify(Buffer.from(raw), { "paddle-signature": sign(raw) }, NOW)).toBe(true);
    expect(p.verify(Buffer.from(raw + " "), { "paddle-signature": sign(raw) }, NOW)).toBe(false);
    expect(p.verify(Buffer.from(raw), { "paddle-signature": sign(raw, NOW / 1000 - 600) }, NOW)).toBe(false);
  });
  it("translates a late payment with 7 days of grace", () => {
    expect(p.parse(Buffer.from(body(data)))).toMatchObject({ shopId: SHOP, status: "past_due", priceRef: "pri_1", graceUntil: "2027-01-08T00:00:00.000Z" });
  });
  it("takes a cancel without a period and skips a subscription that is not ours", () => {
    expect(p.parse(Buffer.from(body({ ...data, status: "canceled", current_billing_period: null })))).toMatchObject({ status: "canceled", periodEnd: "2027-01-10T00:00:01.000Z" });
    expect(p.parse(Buffer.from(body({ ...data, custom_data: null })))).toBeNull();
  });
  it("asks Paddle to retry when the price is not mapped", async () => {
    const tx = { inJobTx: <T>(_shop: string | null, fn: (q: never) => Promise<T>) => fn({ query: async () => ({ rows: [{ outcome: "unknown_price" }] }) } as never) };
    const service = createBillingWebhookService({ tx, providers: [p], now: () => NOW });
    const raw = body(data);
    await expect(service.receive("paddle", Buffer.from(raw), { "paddle-signature": sign(raw) })).rejects.toMatchObject({ status: 503 });
    await expect(service.receive("other", Buffer.from(raw), {})).rejects.toMatchObject({ status: 404 });
  });
});
