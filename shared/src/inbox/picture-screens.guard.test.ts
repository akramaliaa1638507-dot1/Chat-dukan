import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/resources/en.js";
import { ur } from "../i18n/resources/ur.js";

// Text checks over the picture rows of phase 32C (no browser, no device).
const web = readFileSync(
  new URL("../../../frontend/app/conversations-panel.tsx", import.meta.url),
  "utf8",
);
const mobile = readFileSync(
  new URL("../../../mobile/src/components/conversations-panel.tsx", import.meta.url),
  "utf8",
);
const schema = readFileSync(new URL("../schemas/conversations.ts", import.meta.url), "utf8");
const KEYS = [
  "title",
  "product_photo",
  "payment_screenshot",
  "document",
  "other",
  "unreadable",
  "needsYou",
] as const;

describe("picture rows of phase 32C", () => {
  it("both panels show the result of an image as its own block", () => {
    for (const [k, src] of Object.entries({ web, mobile })) {
      expect(src, k).toContain('m.media?.kind === "image" && m.media.analysis');
      expect(src, k).toContain("conversations.pictureHint.${m.media.analysis.kind}");
      expect(src, k).toContain('t("conversations.pictureHint.needsYou")');
    }
  });

  it("the summary is shown as text only, never as markup", () => {
    expect(web).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
    expect(mobile).not.toMatch(/WebView|dangerouslySetInnerHTML/);
  });

  it("the API answer carries only kind, summary and needs_merchant, no payment fields", () => {
    expect(schema).toContain("needs_merchant: z.boolean()");
    expect(schema).not.toMatch(/amount_minor|transaction_id|amount_text/);
  });

  it("every text exists in English and Urdu, and Urdu differs from English", () => {
    for (const key of KEYS) {
      expect(typeof en.conversations.pictureHint[key], key).toBe("string");
      expect(typeof ur.conversations.pictureHint[key], key).toBe("string");
      expect(ur.conversations.pictureHint[key], key).not.toBe(en.conversations.pictureHint[key]);
    }
  });

  it("a payment screenshot is never described as confirmed", () => {
    expect(en.conversations.pictureHint.payment_screenshot).toMatch(/not checked/i);
  });
});
