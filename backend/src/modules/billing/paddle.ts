/**
 * Phase 234: Paddle (Paddle Billing) as a BillingProvider. Signature and subscription fields follow developer.paddle.com as read
 * through search on 2026-12-28. NOT tried against a real or sandbox account. To check there: that custom_data.shop_id of the
 * checkout arrives on the subscription, and the event shapes.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { BillingEvent, BillingProvider } from "./provider.js";

const TOLERANCE_SECONDS = 300;
/** Days a late payer keeps the plan, counted from the start of the unpaid period (Claude's assumption). */
export const PAST_DUE_GRACE_DAYS = 7;

const time = z.string().datetime({ offset: true });
const ref = z.string().min(1).max(200);
const envelope = z.object({ event_id: ref, event_type: ref, occurred_at: time });
const subscription = z.object({
  id: ref,
  status: z.enum(["active", "trialing", "past_due", "paused", "canceled"]),
  custom_data: z.object({ shop_id: z.string().uuid() }).nullish().catch(null),
  items: z.array(z.object({ price: z.object({ id: ref }) })).min(1),
  current_billing_period: z.object({ starts_at: time, ends_at: time }).nullish(),
});

export interface PaddleApi {
  apiKey: string;
  environment: "sandbox" | "live";
  fetchImpl?: typeof fetch;
}

const link = z.string().url().startsWith("https://");
const created = z.object({ data: z.object({ checkout: z.object({ url: link }) }) });
const managed = z.object({ data: z.object({ management_urls: z.object({ update_payment_method: link.nullish(), cancel: link.nullish() }).nullish() }) });

export function createPaddleProvider(secrets: readonly string[], api?: PaddleApi): BillingProvider {
  const call = async (path: string, body?: object): Promise<unknown> => {
    const { apiKey, environment, fetchImpl = fetch } = api as PaddleApi;
    const base = environment === "live" ? "https://api.paddle.com" : "https://sandbox-api.paddle.com";
    const res = await fetchImpl(`${base}${path}`, {
      method: body ? "POST" : "GET",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`paddle answered ${res.status}`);
    return res.json();
  };
  const outbound: Pick<BillingProvider, "checkoutUrl" | "manageLinks"> = api
    ? {
        // The url is the account's default payment link with ?_ptxn=; that page must load Paddle.js (phase 236).
        async checkoutUrl({ shopId, priceRef }) {
          return created.parse(await call("/transactions", { items: [{ price_id: priceRef, quantity: 1 }], collection_mode: "automatic", custom_data: { shop_id: shopId } })).data.checkout.url;
        },
        async manageLinks(subscriptionRef) {
          const urls = managed.parse(await call(`/subscriptions/${encodeURIComponent(subscriptionRef)}`)).data.management_urls;
          return { update_payment_url: urls?.update_payment_method ?? null, cancel_url: urls?.cancel ?? null };
        },
      }
    : {};
  return {
    ...outbound,
    key: "paddle",
    verify(rawBody, headers, nowMs) {
      const header = headers["paddle-signature"];
      if (!header || header.length > 2048) return false;
      const parts = header.split(";").map((p) => p.split("="));
      const ts = parts.find((p) => p[0] === "ts")?.[1];
      // More than one h1 is sent while a secret is being changed.
      const given = parts.filter((p) => p[0] === "h1" && /^[0-9a-f]{64}$/i.test(p[1] ?? "")).map((p) => Buffer.from(p[1] as string, "hex"));
      if (!ts || !/^\d{1,12}$/.test(ts) || given.length === 0) return false;
      let match = false;
      for (const secret of secrets) {
        const expected = createHmac("sha256", secret).update(`${ts}:`).update(rawBody).digest();
        for (const g of given) if (timingSafeEqual(expected, g)) match = true;
      }
      return match && Math.abs(nowMs / 1000 - Number(ts)) <= TOLERANCE_SECONDS;
    },
    parse(rawBody): BillingEvent | null {
      const body = JSON.parse(rawBody.toString("utf8")) as { data?: unknown };
      const head = envelope.parse(body);
      if (!head.event_type.startsWith("subscription.")) return null;
      const sub = subscription.parse(body.data);
      const shopId = sub.custom_data?.shop_id;
      if (!shopId) return null; // not made by our checkout
      const over = sub.status === "paused" || sub.status === "canceled";
      const period = sub.current_billing_period;
      if (!period && !over) throw new Error("a running subscription has no billing period");
      // Paused and canceled subscriptions have no period: the plan is off, so a one second period is enough.
      const periodStart = period?.starts_at ?? head.occurred_at;
      const periodEnd = period?.ends_at ?? new Date(Date.parse(head.occurred_at) + 1000).toISOString();
      return {
        eventRef: head.event_id,
        occurredAt: head.occurred_at,
        shopId,
        subscriptionRef: sub.id,
        priceRef: (sub.items[0] as { price: { id: string } }).price.id,
        status: sub.status,
        periodStart,
        periodEnd,
        graceUntil: sub.status === "past_due" ? new Date(Date.parse(periodStart) + PAST_DUE_GRACE_DAYS * 86_400_000).toISOString() : null,
      };
    },
  };
}
