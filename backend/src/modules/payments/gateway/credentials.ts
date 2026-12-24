import type { Queryable, TxRunner } from "../../../db/pool.js";
import type { CredentialStore } from "../../../secrets/credentials.js";
import { MIN_WEBHOOK_SECRET_LENGTH } from "../../../webhooks/secrets.js";
import type { WebhookSecretResolver } from "../../../webhooks/secrets.js";
import type { GatewayAccount, GatewayCredentials } from "./port.js";
import type { GatewayRegistry } from "./registry.js";

/**
 * Phase 108: where a merchant's gateway credentials come from. A merchant connects their OWN gateway account; its secrets live in the encrypted credential
 * store (phase 5) as ONE secret per integration account: a JSON object of text values (for example an API key and the `webhook_secret` of the gateway). Reading
 * is for the server only: nothing here returns a secret to a client, logs it or writes it to an audit row. The connection screen that puts them there comes
 * with the first adapter (its fields depend on the provider).
 */
export interface GatewayAccountRepo {
  /** The kind, key and status of one integration account of this shop (row security shows this shop's rows only). */
  find(
    q: Queryable,
    shopId: string,
    accountId: string,
  ): Promise<{ providerType: string; providerKey: string; status: string } | null>;
}

export const pgGatewayAccountRepo: GatewayAccountRepo = {
  async find(q, shopId, accountId) {
    const { rows } = await q.query<{ provider_type: string; provider_key: string; status: string }>(
      "select provider_type, provider_key, status from public.integration_accounts where shop_id = $1 and id = $2",
      [shopId, accountId],
    );
    const r = rows[0];
    return r
      ? { providerType: r.provider_type, providerKey: r.provider_key, status: r.status }
      : null;
  },
};

const MAX_KEYS = 20;
const MAX_VALUE = 4000;
const KEY = /^[a-z][a-z0-9_]{0,63}$/;

/** The stored text as a credentials object, or null when it is not a plain object of short texts (a damaged or hand-made secret is never half used). */
export function parseCredentials(text: string): Record<string, string> | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const entries = Object.entries(v as Record<string, unknown>);
  if (entries.length < 1 || entries.length > MAX_KEYS) return null;
  const out: Record<string, string> = {};
  for (const [k, val] of entries) {
    if (!KEY.test(k) || typeof val !== "string" || val.length < 1 || val.length > MAX_VALUE)
      return null;
    out[k] = val;
  }
  return out;
}

/** `GatewayCredentials` over the credential store. Null (never connected, revoked, not a gateway account, wrong provider, damaged) means "not connected". */
export function credentialStoreGatewayCredentials(deps: {
  tx: TxRunner;
  store: CredentialStore;
  repo?: GatewayAccountRepo;
}): GatewayCredentials {
  const repo = deps.repo ?? pgGatewayAccountRepo;
  return {
    async load(shopId, integrationAccountId, providerKey): Promise<GatewayAccount | null> {
      const account = await deps.tx.inJobTx(shopId, (q) =>
        repo.find(q, shopId, integrationAccountId),
      );
      if (
        !account ||
        account.providerType !== "gateway" ||
        account.providerKey !== providerKey ||
        account.status !== "connected"
      )
        return null;
      const secret = await deps.store.get(shopId, integrationAccountId, { type: "system" });
      if (secret === null) return null;
      const credentials = parseCredentials(secret);
      return credentials === null
        ? null
        : { shopId, integrationAccountId, providerKey, credentials };
    },
  };
}

/**
 * The secrets the webhook framework checks a signature with. A gateway's account secret is its `webhook_secret` among the stored credentials (at least 16
 * characters, so a placeholder is never accepted); every other provider is answered by `base`. No credentials, no secret: the event is refused.
 */
export function gatewayWebhookSecrets(
  base: WebhookSecretResolver,
  gateways: GatewayRegistry,
  credentials: GatewayCredentials | null,
): WebhookSecretResolver {
  return {
    appSecrets: (providerKey) => base.appSecrets(providerKey),
    async accountSecrets(account) {
      if (!gateways.get(account.providerKey)) return base.accountSecrets(account);
      if (credentials === null) return [];
      const loaded = await credentials.load(
        account.shopId,
        account.integrationAccountId,
        account.providerKey,
      );
      const secret = loaded?.credentials["webhook_secret"];
      return secret !== undefined && secret.length >= MIN_WEBHOOK_SECRET_LENGTH
        ? [Buffer.from(secret, "utf8")]
        : [];
    },
  };
}
