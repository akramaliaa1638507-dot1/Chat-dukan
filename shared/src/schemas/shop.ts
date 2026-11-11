import { z } from "zod";
import { isCountryCode } from "../registry/countries.js";

export const shopStatusSchema = z.enum(["onboarding", "active", "suspended", "closed"]);

export const shopSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  business_country: z.string(),
  default_language: z.string(),
  default_currency: z.string(),
  timezone: z.string(),
  status: shopStatusSchema,
});

/** A shop as seen by one member: the shop plus that member's role and permissions in it. */
export const shopMembershipSchema = shopSchema.extend({
  role_key: z.string(),
  /** Plain strings on purpose: a newer server may send a permission an older app does not know. */
  permissions: z.array(z.string()),
});

export const myShopsResponseSchema = z.object({
  shops: z.array(shopMembershipSchema),
});

/**
 * Body of POST /v1/shops. The business country is the one verified fact the defaults come from
 * (brief 3.1). Currency is never sent by the client: it comes from the country pack.
 */
export const createShopRequestSchema = z.object({
  name: z.string().trim().min(2).max(80),
  business_country: z.string().refine(isCountryCode, { message: "Unknown country" }),
  /** Optional. Must be one of the country's languages. Default: the country's default language. */
  default_language: z.string().min(2).max(16).optional(),
  /** Optional. Must be one of the country's time zones. Required when the country has several. */
  timezone: z.string().min(3).max(64).optional(),
});

export type Shop = z.infer<typeof shopSchema>;
export type ShopMembership = z.infer<typeof shopMembershipSchema>;
export type MyShopsResponse = z.infer<typeof myShopsResponseSchema>;
export type CreateShopRequest = z.infer<typeof createShopRequestSchema>;
