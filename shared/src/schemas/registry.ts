import { z } from "zod";
import { isCurrencyCode } from "../registry/currencies.js";

export const moneySchema = z.object({
  amount_minor: z.number().int(),
  currency: z.string().refine(isCurrencyCode, { message: "Unknown currency" }),
});

export const countrySummarySchema = z.object({
  code: z.string(),
  nameEn: z.string(),
  nameNative: z.string(),
  currency: z.string(),
  defaultLanguage: z.string(),
  languages: z.array(z.string()),
  rollout: z.enum(["launch", "later", "needs_approval"]),
  /** Decided by the server, never by the client. */
  enabled: z.boolean(),
});

export const countriesResponseSchema = z.object({
  countries: z.array(countrySummarySchema),
});

export const merchantDefaultsSchema = z.object({
  country: z.string(),
  language: z.string(),
  currency: z.string().refine(isCurrencyCode, { message: "Unknown currency" }),
  timezone: z.string().nullable(),
  cod: z.boolean(),
  aiOrderMode: z.enum(["automatic", "approval"]),
  autoOrderValueLimit: moneySchema.nullable(),
  messageRetentionDays: z.number().int().positive(),
  mediaRetentionDays: z.number().int().positive(),
  reservationHold: z.object({
    codHours: z.number().int().positive(),
    gatewayLinkMinutes: z.number().int().positive(),
    manualReviewHours: z.number().int().positive(),
  }),
});

export type CountrySummary = z.infer<typeof countrySummarySchema>;
export type CountriesResponse = z.infer<typeof countriesResponseSchema>;
export type MerchantDefaults = z.infer<typeof merchantDefaultsSchema>;
