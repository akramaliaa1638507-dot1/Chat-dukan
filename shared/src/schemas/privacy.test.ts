import { describe, expect, it } from "vitest";
import {
  AI_MEMORY_DAYS,
  DEFAULT_RETENTION,
  RETENTION_CHAT_DAYS,
  RETENTION_MEDIA_DAYS,
  deleteCustomerRequestSchema,
  recordConsentRequestSchema,
  retentionSettingsSchema,
  updatePrivacySettingsRequestSchema,
} from "./privacy.js";

const U = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

describe("retention settings", () => {
  it("defaults are inside the allowed lists", () => {
    expect(retentionSettingsSchema.safeParse(DEFAULT_RETENTION).success).toBe(true);
    expect(RETENTION_CHAT_DAYS).toContain(DEFAULT_RETENTION.retention_chat_days);
    expect(RETENTION_MEDIA_DAYS).toContain(DEFAULT_RETENTION.retention_media_days);
    expect(AI_MEMORY_DAYS).toContain(DEFAULT_RETENTION.ai_memory_days);
  });
  it("chat retention keeps the floor of 90 days from the brief", () => {
    expect(Math.min(...RETENTION_CHAT_DAYS)).toBe(90);
    expect(
      updatePrivacySettingsRequestSchema.safeParse({
        ...DEFAULT_RETENTION,
        retention_chat_days: 30,
      }).success,
    ).toBe(false);
  });
  it("refuses unknown values, missing values and unknown fields", () => {
    expect(
      updatePrivacySettingsRequestSchema.safeParse({
        ...DEFAULT_RETENTION,
        retention_media_days: 45,
      }).success,
    ).toBe(false);
    expect(updatePrivacySettingsRequestSchema.safeParse({ retention_chat_days: 90 }).success).toBe(
      false,
    );
    expect(
      updatePrivacySettingsRequestSchema.safeParse({ ...DEFAULT_RETENTION, shop_id: U }).success,
    ).toBe(false);
    expect(
      updatePrivacySettingsRequestSchema.safeParse({ ...DEFAULT_RETENTION, ai_memory_days: "365" })
        .success,
    ).toBe(false);
    expect(updatePrivacySettingsRequestSchema.safeParse(DEFAULT_RETENTION).success).toBe(true);
  });
});

describe("consent and deletion bodies", () => {
  const consent = {
    customer_id: U,
    purpose: "marketing",
    granted: true,
    text_version: "privacy-2026-11",
  };
  it("accepts a valid consent, with or without a channel", () => {
    expect(recordConsentRequestSchema.safeParse(consent).success).toBe(true);
    expect(recordConsentRequestSchema.safeParse({ ...consent, channel: "whatsapp" }).success).toBe(
      true,
    );
  });
  it("refuses a bad purpose, channel, id, empty or long version, and extra fields (no shop id from the client)", () => {
    for (const bad of [
      { ...consent, purpose: "spam" },
      { ...consent, channel: "pigeon" },
      { ...consent, customer_id: "x" },
      { ...consent, text_version: " " },
      { ...consent, text_version: "v".repeat(41) },
      { ...consent, shop_id: U },
      { ...consent, granted: "yes" },
    ])
      expect(recordConsentRequestSchema.safeParse(bad).success).toBe(false);
  });
  it("deletion needs confirm: true, nothing else counts", () => {
    expect(deleteCustomerRequestSchema.safeParse({ customer_id: U, confirm: true }).success).toBe(
      true,
    );
    for (const bad of [
      { customer_id: U },
      { customer_id: U, confirm: false },
      { customer_id: U, confirm: "true" },
      { customer_id: U, confirm: true, shop_id: U },
    ]) {
      expect(deleteCustomerRequestSchema.safeParse(bad).success).toBe(false);
    }
  });
});
