import type { WebhookProvider } from "../../../webhooks/provider.js";
import type {
  CreateLinkInput,
  CreatedLink,
  GatewayAccount,
  GatewayCredentials,
  GatewayPaymentFacts,
  PaymentGateway,
} from "./port.js";

/** Tests only: a gateway that does what the test says and records every call. */
export function makeFakeGateway(key = "fakepay") {
  const state = {
    calls: [] as string[],
    link: {
      externalPaymentId: "ext-1",
      linkUrl: "https://pay.example.test/l/abc",
      expiresAt: null,
    } as CreatedLink,
    facts: {
      externalPaymentId: "ext-1",
      state: "pending",
      amountMinor: 5300,
      currency: "PKR",
      reference: null,
    } as GatewayPaymentFacts,
    failCreate: false,
    failFetch: false,
    hang: false,
    seen: [] as GatewayAccount[],
  };
  const webhook: WebhookProvider = {
    key,
    secretScope: "account",
    scheme: {
      kind: "hmac",
      algorithm: "sha512",
      signatureHeader: "x-fake-signature",
      encoding: "hex",
      signed: "body",
    },
    peekAccount: (raw) => {
      try {
        const v = JSON.parse(raw.toString("utf8")) as { account?: unknown };
        return typeof v.account === "string" ? v.account : null;
      } catch {
        return null;
      }
    },
    parse: (raw) => {
      const v = JSON.parse(raw.toString("utf8")) as {
        id?: string;
        type?: string;
        account?: string;
        payment?: string;
      };
      return {
        eventType: v.type ?? "unknown",
        dedupeKey: v.id ?? null,
        externalAccountId: v.account ?? null,
        occurredAt: null,
        payload: v,
      };
    },
  };
  const gateway: PaymentGateway = {
    key,
    webhook,
    paymentRefOf: (payload) => {
      const p = (payload as { payment?: unknown } | null)?.payment;
      return typeof p === "string" && p.length > 0 ? p : null;
    },
    async createLink(account: GatewayAccount, input: CreateLinkInput) {
      state.calls.push(`create ${input.reference} ${input.amountMinor} ${input.currency}`);
      state.seen.push(account);
      if (state.hang) await new Promise(() => undefined);
      if (state.failCreate) throw new Error("provider said: invalid api key sk_live_SECRET");
      return state.link;
    },
    async fetchPayment(account: GatewayAccount, id: string) {
      state.calls.push(`fetch ${id}`);
      state.seen.push(account);
      if (state.failFetch) throw new Error("provider down");
      return state.facts;
    },
  };
  const credentials: GatewayCredentials & { connected: boolean } = {
    connected: true,
    async load(shopId, integrationAccountId, providerKey) {
      return credentials.connected
        ? { shopId, integrationAccountId, providerKey, credentials: { api_key: "sk_live_SECRET" } }
        : null;
    },
  };
  return { gateway, credentials, state };
}
