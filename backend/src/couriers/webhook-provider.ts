import { createHash } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { WebhookParseError } from "../webhooks/provider.js";
import type { WebhookProvider } from "../webhooks/provider.js";
import type { WebhookRegistry } from "../webhooks/registry.js";
import type { WebhookSecretResolver } from "../webhooks/secrets.js";
import type { CredentialStore } from "../secrets/index.js";
import type { CourierAdapter, ShipmentEvent } from "./adapter.js";
import type { CourierRegistry } from "./registry.js";

/**
 * A courier adapter as a provider of the webhook framework (phase 173). The webhook key is the courier key, which is also the
 * `provider_key` of the shop's integration account. Every shop has its own secret: `webhook_secret` in the stored credential JSON.
 */
type WebhookCourier = CourierAdapter & Required<Pick<CourierAdapter, "verifyWebhook" | "parseWebhook" | "webhookAccount">>;

export const takesWebhooks = (a: CourierAdapter): a is WebhookCourier =>
  a.capabilities.has("webhook") && typeof a.verifyWebhook === "function" && typeof a.parseWebhook === "function" && typeof a.webhookAccount === "function";

const flat = (h: IncomingHttpHeaders): Record<string, string | undefined> =>
  Object.fromEntries(Object.entries(h).map(([k, v]) => [k, typeof v === "string" ? v : undefined]));

/** Only these facts are kept in the inbox; `provider_data` may hold personal data and is dropped. */
const keep = (e: ShipmentEvent) => ({
  event_id: e.event_id,
  external_id: e.external_id,
  status: e.status,
  occurred_at: e.occurred_at,
  ...(e.collected_minor === undefined ? {} : { collected_minor: e.collected_minor }),
});

export function createCourierProvider(a: WebhookCourier): WebhookProvider {
  return {
    key: a.key,
    secretScope: "account",
    scheme: {
      kind: "custom",
      verify: ({ raw, headers, secrets }) => (secrets.some((s) => a.verifyWebhook(flat(headers), raw, s.toString("utf8"))) ? "ok" : "bad_signature"),
    },
    peekAccount: (raw, headers) => a.webhookAccount(flat(headers), raw),
    parse(raw, headers) {
      let events: ShipmentEvent[];
      try {
        events = a.parseWebhook(flat(headers), raw);
      } catch {
        throw new WebhookParseError("the courier body could not be read");
      }
      return {
        eventType: "tracking",
        dedupeKey: createHash("sha256").update(raw).digest("hex"),
        externalAccountId: a.webhookAccount(flat(headers), raw),
        occurredAt: null,
        payload: { events: events.map(keep) },
      };
    },
  };
}

export function registerCourierWebhooks(couriers: CourierRegistry, webhooks: WebhookRegistry): void {
  for (const key of couriers.keys()) {
    const a = couriers.get(key);
    if (a && takesWebhooks(a)) webhooks.register(createCourierProvider(a));
  }
}

/** Account secrets of couriers; every other provider is answered by `base`. Any failure gives no secret (the request is refused). */
export function courierWebhookSecrets(base: WebhookSecretResolver, couriers: CourierRegistry, store: Pick<CredentialStore, "get"> | null): WebhookSecretResolver {
  return {
    appSecrets: (providerKey) => base.appSecrets(providerKey),
    async accountSecrets(account) {
      if (!couriers.get(account.providerKey)) return base.accountSecrets(account);
      try {
        const raw = store ? await store.get(account.shopId, account.integrationAccountId, { type: "system" }) : null;
        const secret = raw === null ? undefined : (JSON.parse(raw) as Record<string, unknown> | null)?.["webhook_secret"];
        return typeof secret === "string" && secret.length >= 16 ? [Buffer.from(secret, "utf8")] : [];
      } catch {
        return [];
      }
    },
  };
}
