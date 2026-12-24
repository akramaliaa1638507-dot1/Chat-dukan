/**
 * Phase 107 (old name 37, part 1): the PORT every payment gateway adapter fills. A gateway takes the customer's money into the MERCHANT's own account
 * (ChatDukan never holds money, brief section 1). Two things only are asked of an adapter: make a checkout link for one payment, and tell, when asked,
 * what the provider itself says about one payment. A webhook is never trusted by itself: it only says "look at this payment", and the service then asks
 * `fetchPayment` (docs/02 section 3: verify by calling the provider API before confirming money). No real provider exists here; the first adapter and the
 * merchant's connection of credentials are phase 108. Nothing in this file names a provider.
 */
import type { WebhookProvider } from "../../../webhooks/provider.js";

export type GatewayPaymentState = "pending" | "authorized" | "paid" | "failed" | "expired";

/** The merchant's connected account and its credentials, handed to an adapter for one call. The secret values never leave the call. */
export interface GatewayAccount {
  shopId: string;
  integrationAccountId: string;
  providerKey: string;
  /** Named secrets as the provider needs them (an API key, a merchant id). Never logged, never stored in a payment. */
  credentials: Readonly<Record<string, string>>;
}

export interface CreateLinkInput {
  /** Our payment id. The provider keeps it as its own reference for the payment and echoes it back, so the answer of `fetchPayment` can be matched. */
  reference: string;
  amountMinor: number;
  currency: string;
  /** Short text the customer sees on the checkout page. No personal data. */
  description: string;
  expiresAt: Date | null;
}

export interface CreatedLink {
  externalPaymentId: string;
  linkUrl: string;
  /** What the provider set, when it set one. */
  expiresAt: Date | null;
}

/** What the provider says about one payment, read by us just now. */
export interface GatewayPaymentFacts {
  externalPaymentId: string;
  state: GatewayPaymentState;
  /** The amount and currency the provider holds for this payment. Null when the provider did not say (then nothing is confirmed). */
  amountMinor: number | null;
  currency: string | null;
  /** The reference we gave in `createLink`, when the provider returns it. */
  reference: string | null;
}

export interface PaymentGateway {
  key: string;
  /**
   * The inbound webhook of this gateway in the shape of the webhook framework (signature, replay window, parsing). Its key is the key of the gateway and its
   * secret scope is "account": every merchant has the gateway's own secret (the `webhook_secret` among the stored credentials), never one for all.
   */
  webhook: WebhookProvider;
  /** From a stored event payload to the provider's payment id, or null when the event is not about one payment. Nothing else of the body is trusted. */
  paymentRefOf(payload: unknown): string | null;
  createLink(account: GatewayAccount, input: CreateLinkInput): Promise<CreatedLink>;
  fetchPayment(account: GatewayAccount, externalPaymentId: string): Promise<GatewayPaymentFacts>;
}

/** Where the service gets the merchant's credentials. Phase 108 fills it from the secret store; null means "not connected". */
export interface GatewayCredentials {
  load(
    shopId: string,
    integrationAccountId: string,
    providerKey: string,
  ): Promise<GatewayAccount | null>;
}
