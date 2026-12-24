import type { Policy } from "./limiter.js";

/**
 * Starting values. They are guesses chosen by Claude (brief assumption 19) and must be tuned from real
 * traffic (phase 53 metrics, phase 55 load test). Many phones in Pakistan share one carrier IP address
 * (carrier-grade NAT), so the per-IP numbers are deliberately high: the real limits are per user and
 * per shop.
 */
export const DEFAULT_POLICIES = {
  /** Every request, before anything is parsed. Protects the server itself. */
  ip: { name: "ip", limit: 600, windowMs: 60_000 },
  /** Requests whose token was refused (not second-factor or email refusals). Limits wasted verification work. */
  authFailures: { name: "authfail", limit: 100, windowMs: 15 * 60_000, failClosed: true },
  /** A signed-in person, across all shops. */
  user: { name: "user", limit: 240, windowMs: 60_000 },
  /** One shop, across all its members (per-tenant fairness, docs/03 section 7 item 6). */
  shop: { name: "shop", limit: 1200, windowMs: 60_000 },
  /** Creating shops. The five-shop cap in the database stays as the hard limit. */
  createShop: { name: "create_shop", limit: 10, windowMs: 60 * 60_000, failClosed: true },
  /** Reading the audit log (large reads). */
  auditRead: { name: "audit_read", limit: 30, windowMs: 60_000 },
  /** Privacy settings, consent and request lists. */
  privacy: { name: "privacy", limit: 60, windowMs: 60_000 },
  /** Reading and changing shop settings. */
  settings: { name: "settings", limit: 60, windowMs: 60_000 },
  /** Products, variants and the catalog reference data (lists, edits). */
  catalog: { name: "catalog", limit: 120, windowMs: 60_000 },
  /** Bulk product import: one call is up to 500 rows, so fewer calls are allowed. */
  catalogImport: { name: "catalog_import", limit: 30, windowMs: 60_000 },
  /** The setup wizard: reading and saving steps. */
  onboarding: { name: "onboarding", limit: 60, windowMs: 60_000 },
  /**
   * The public catalog page. Counted per client network (IP), because a visitor has no account. The people behind one carrier address
   * share this number (carrier-grade NAT), so it is generous; the global per-IP limit still applies on top. Phase 16.
   */
  publicCatalog: { name: "public_catalog", limit: 120, windowMs: 60_000 },
  /**
   * The website chat widget (phase 21), counted per client network. `publicWebChat` covers opening the widget and the polling of replies
   * (one open widget asks every few seconds, so it is generous); `publicWebChatSend` covers sending, which is what creates work and rows.
   * `webChatShop` is counted PER SHOP (the service uses it): all visitors of one shop together cannot flood its inbox. Starting values
   * chosen by Claude (brief item 193), to be tuned from real traffic.
   */
  publicWebChat: { name: "public_web_chat", limit: 300, windowMs: 60_000 },
  publicWebChatSend: { name: "public_web_chat_send", limit: 20, windowMs: 60_000 },
  webChatShop: { name: "web_chat_shop", limit: 300, windowMs: 60_000 },
  /**
   * Webhooks (phase 17). Providers send many events from few addresses, so the global per-IP limit does not apply to /webhooks.
   * `webhook` is an overload backstop per sender address, high on purpose (about 100 events a second). `webhookFailures` counts only
   * REFUSED requests (bad signature, unknown provider) per address, so forged traffic is stopped early while real events are never counted.
   * A failed limiter store lets events through (fail open): losing a provider's event is worse than a forged one that is refused anyway.
   */
  webhook: { name: "webhook", limit: 6000, windowMs: 60_000 },
  webhookFailures: { name: "webhook_fail", limit: 60, windowMs: 15 * 60_000 },
  /** Customer export and deletion: heavy and irreversible. Per person. */
  privacyRequest: { name: "privacy_request", limit: 10, windowMs: 60 * 60_000, failClosed: true },
  /** The inbox screens: lists, threads, replies, status changes (members, not customers). */
  conversations: { name: "conversations", limit: 240, windowMs: 60_000 },
  /** Customer records and their addresses (members). */
  customers: { name: "customers", limit: 120, windowMs: 60_000 },
  /**
   * The merchant assistant (phase 33B-2): threads and messages of one member, per person. A sent message starts a paid AI run, so this is
   * far lower than the inbox. The budgets and the call rate of the AI gateway stay the real cost limits; this keeps one person from flooding the queue.
   * Starting value chosen by Claude (brief item 382), to be tuned from real use.
   */
  aiAssistant: { name: "ai_assistant", limit: 30, windowMs: 60_000 },
  /**
   * Incoming customer messages, per customer (phase 19, key = principalKey("customer", hash of shop, channel and the channel's id)).
   * Over the SOFT limit a message is still stored (a customer message is never thrown away) but it does not start the AI.
   * Over the HARD limit the message is not stored at all and the adapter answers its provider normally (a flood from one number).
   * Starting values chosen by Claude (brief item 159), to be tuned from real traffic.
   */
  customerInbound: { name: "customer_inbound", limit: 20, windowMs: 60_000 },
  customerInboundHard: { name: "customer_inbound_hard", limit: 600, windowMs: 60 * 60_000 },
} as const satisfies Record<string, Policy>;

export type Policies = { [K in keyof typeof DEFAULT_POLICIES]: Policy };
