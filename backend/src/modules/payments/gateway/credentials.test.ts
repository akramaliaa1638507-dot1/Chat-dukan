import { describe, expect, it } from "vitest";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import type { CredentialStore } from "../../../secrets/credentials.js";
import { envWebhookSecrets } from "../../../webhooks/secrets.js";
import { ACCOUNT, SHOP } from "../fake-repo.test-support.js";
import {
  credentialStoreGatewayCredentials,
  gatewayWebhookSecrets,
  parseCredentials,
} from "./credentials.js";
import { makeFakeGateway } from "./fake-gateway.test-support.js";
import { GatewayRegistry } from "./registry.js";

// Phase 108: where the merchant's gateway credentials come from.
const KEY = "fakepay";
const q = {} as Queryable;
function setup(
  over: {
    account?: { providerType: string; providerKey: string; status: string } | null;
    secret?: string | null;
  } = {},
) {
  const reads: string[] = [];
  const tx = {
    inJobTx: (_s: string, fn: (q: Queryable) => Promise<unknown>) => {
      reads.push("tx");
      return fn(q);
    },
  } as unknown as TxRunner;
  const store: CredentialStore = {
    put: async () => {
      throw new Error("never written here");
    },
    revoke: async () => {
      throw new Error("never revoked here");
    },
    get: async (s, a, actor) => {
      reads.push(`get ${s} ${a} ${actor.type}`);
      return over.secret === undefined
        ? JSON.stringify({ api_key: "sk_test_1", webhook_secret: "whsec_0123456789abcdef" })
        : over.secret;
    },
  };
  const repo = {
    find: async () =>
      over.account === undefined
        ? { providerType: "gateway", providerKey: KEY, status: "connected" }
        : over.account,
  };
  return { reads, creds: credentialStoreGatewayCredentials({ tx, store, repo }) };
}

describe("parseCredentials", () => {
  it("accepts a plain object of short texts and nothing else", () => {
    expect(parseCredentials('{"api_key":"a","webhook_secret":"b"}')).toEqual({
      api_key: "a",
      webhook_secret: "b",
    });
    for (const bad of [
      "",
      "nope",
      "[]",
      "5",
      "null",
      "{}",
      '{"A":"x"}',
      '{"a":5}',
      '{"a":""}',
      `{"a":"${"x".repeat(4001)}"}`,
      JSON.stringify(Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, "v"]))),
    ])
      expect(parseCredentials(bad), bad.slice(0, 20)).toBeNull();
  });
});

describe("credentialStoreGatewayCredentials", () => {
  it("loads the credentials of a connected gateway account of this shop, reading the secret as the system", async () => {
    const t = setup();
    expect(await t.creds.load(SHOP, ACCOUNT, KEY)).toEqual({
      shopId: SHOP,
      integrationAccountId: ACCOUNT,
      providerKey: KEY,
      credentials: { api_key: "sk_test_1", webhook_secret: "whsec_0123456789abcdef" },
    });
    expect(t.reads).toEqual(["tx", `get ${SHOP} ${ACCOUNT} system`]);
  });
  it("not connected means null, and the secret is not even read: no account, another kind, another provider, not connected, revoked, damaged", async () => {
    for (const over of [
      { account: null },
      { account: { providerType: "channel", providerKey: KEY, status: "connected" } },
      { account: { providerType: "gateway", providerKey: "other", status: "connected" } },
      { account: { providerType: "gateway", providerKey: KEY, status: "pending" } },
      { account: { providerType: "gateway", providerKey: KEY, status: "revoked" } },
    ]) {
      const t = setup(over);
      expect(await t.creds.load(SHOP, ACCOUNT, KEY), JSON.stringify(over)).toBeNull();
      expect(t.reads.filter((r) => r.startsWith("get"))).toEqual([]);
    }
    for (const secret of [null, "not json", "[]"])
      expect(await setup({ secret }).creds.load(SHOP, ACCOUNT, KEY)).toBeNull();
  });
});

describe("gatewayWebhookSecrets", () => {
  const base = envWebhookSecrets({});
  const gateways = new GatewayRegistry().register(makeFakeGateway(KEY).gateway);
  it("a gateway's account secret is the webhook_secret of the stored credentials; another provider is answered by the base resolver", async () => {
    const r = gatewayWebhookSecrets(base, gateways, setup().creds);
    expect(
      (
        await r.accountSecrets({ shopId: SHOP, integrationAccountId: ACCOUNT, providerKey: KEY })
      ).map((b) => b.toString("utf8")),
    ).toEqual(["whsec_0123456789abcdef"]);
    expect(
      await r.accountSecrets({
        shopId: SHOP,
        integrationAccountId: ACCOUNT,
        providerKey: "whatsapp",
      }),
    ).toEqual([]);
  });
  it("no credentials, a missing or a short secret, or no secret store: no secret, so the event is refused", async () => {
    expect(
      await gatewayWebhookSecrets(base, gateways, setup({ account: null }).creds).accountSecrets({
        shopId: SHOP,
        integrationAccountId: ACCOUNT,
        providerKey: KEY,
      }),
    ).toEqual([]);
    expect(
      await gatewayWebhookSecrets(
        base,
        gateways,
        setup({ secret: JSON.stringify({ api_key: "k" }) }).creds,
      ).accountSecrets({ shopId: SHOP, integrationAccountId: ACCOUNT, providerKey: KEY }),
    ).toEqual([]);
    expect(
      await gatewayWebhookSecrets(
        base,
        gateways,
        setup({ secret: JSON.stringify({ webhook_secret: "short" }) }).creds,
      ).accountSecrets({ shopId: SHOP, integrationAccountId: ACCOUNT, providerKey: KEY }),
    ).toEqual([]);
    expect(
      await gatewayWebhookSecrets(base, gateways, null).accountSecrets({
        shopId: SHOP,
        integrationAccountId: ACCOUNT,
        providerKey: KEY,
      }),
    ).toEqual([]);
  });
});
