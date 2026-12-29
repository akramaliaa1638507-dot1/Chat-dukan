import { z } from "zod";

/**
 * Phase 146 (old name 54, part 1): server-side feature flags (table of migration 59).
 * WHICH flags exist, where each may be set and what each does when no row exists is decided HERE, in code. The database only stores
 * the rows the platform team sets. To add a flag later: one line in FEATURE_FLAGS, nothing else.
 *
 * How a question is answered (resolveFlag), in this order:
 *  1. The rows that APPLY are the global row, the row of the asked country and the row of the asked shop (only for scopes the flag allows).
 *  2. No row applies: the code default.
 *  3. Any applying row says off: OFF. An emergency "off for everyone" cannot be undone by a country or shop row.
 *  4. Otherwise (a row says on): ON.
 * An unknown key is OFF (fails closed).
 */

export type FlagScope = "global" | "country" | "shop";

export interface FlagDefinition {
  /** Where a row may be set for this flag. A row at any other scope is ignored when reading. */
  scopes: readonly FlagScope[];
  /** What the flag is when no row applies. */
  default: boolean;
  /** One line for the admin screen (phase 149). */
  description: string;
}

export const FEATURE_FLAGS = {
  // A country is live for signup, onboarding and packs only when this is on for it. The server setting ENABLED_COUNTRIES stays the way until phase 147 switches the code over.
  "country.enabled": { scopes: ["country"], default: false, description: "The country is live: merchants can sign up and set up shops there." },
  "ai.merchant_assistant.enabled": { scopes: ["global", "shop"], default: true, description: "The merchant assistant may run (for everyone, or for one shop)." },
  "ai.company_assistant.enabled": { scopes: ["global"], default: true, description: "The company assistant (platform AI) may run." },
  "channel.whatsapp.enabled": { scopes: ["global", "country", "shop"], default: true, description: "WhatsApp: new work is accepted. Off keeps old records and history." },
  "channel.web_chat.enabled": { scopes: ["global", "country", "shop"], default: true, description: "Website live chat: new work is accepted. Off keeps old records and history." },
  "channel.telegram.enabled": { scopes: ["global", "country", "shop"], default: true, description: "Telegram: new work is accepted. Off keeps old records and history." },
  "channel.messenger.enabled": { scopes: ["global", "country", "shop"], default: true, description: "Facebook Messenger: new work is accepted. Off keeps old records and history." },
  "channel.instagram.enabled": { scopes: ["global", "country", "shop"], default: true, description: "Instagram messages: new work is accepted. Off keeps old records and history." },
  "channel.shopify.enabled": { scopes: ["global", "country", "shop"], default: true, description: "Shopify: connecting and syncing. Off keeps old records and history." },
  "channel.woocommerce.enabled": { scopes: ["global", "country", "shop"], default: true, description: "WooCommerce: connecting and syncing. Off keeps old records and history." },
  "channel.google_sheets.enabled": { scopes: ["global", "country", "shop"], default: true, description: "Google Sheets: connecting and writing. Off keeps the sheet as it is." },
} as const satisfies Record<string, FlagDefinition>;

export type FlagKey = keyof typeof FEATURE_FLAGS;
export const FLAG_KEYS = Object.keys(FEATURE_FLAGS) as FlagKey[];

export function isFlagKey(key: string): key is FlagKey {
  return Object.prototype.hasOwnProperty.call(FEATURE_FLAGS, key);
}

/** One stored row, as the database reader returns it. */
export const flagRowSchema = z.object({
  flag_key: z.string(),
  scope: z.enum(["global", "country", "shop"]),
  scope_value: z.string().nullable(),
  enabled: z.boolean(),
});
export type FlagRow = z.infer<typeof flagRowSchema>;

export interface FlagContext {
  /** The VERIFIED country code of the shop or merchant (upper case), never a client value. */
  country?: string | null;
  /** The shop the question is about. */
  shopId?: string | null;
}

export type FlagSource = "unknown_key" | "default" | "row_off" | "row_on";
export interface FlagAnswer {
  enabled: boolean;
  source: FlagSource;
}

export function resolveFlag(key: string, rows: readonly FlagRow[], ctx: FlagContext = {}): FlagAnswer {
  if (!isFlagKey(key)) return { enabled: false, source: "unknown_key" };
  const def: FlagDefinition = FEATURE_FLAGS[key];
  const applying = rows.filter((r) => {
    if (r.flag_key !== key || !def.scopes.includes(r.scope)) return false;
    if (r.scope === "global") return r.scope_value === null;
    if (r.scope === "country") return ctx.country != null && r.scope_value === ctx.country;
    return ctx.shopId != null && r.scope_value === ctx.shopId;
  });
  if (applying.length === 0) return { enabled: def.default, source: "default" };
  if (applying.some((r) => !r.enabled)) return { enabled: false, source: "row_off" };
  return { enabled: true, source: "row_on" };
}
