import { describe, expect, it } from "vitest";
import { createApiClient } from "../api/client.js";
import {
  createWhatsAppTemplate,
  listWhatsAppTemplates,
  sendWhatsAppTemplate,
  syncWhatsAppTemplates,
} from "../api/whatsapp-templates-endpoints.js";
import {
  createWhatsAppTemplateRequestSchema,
  sendWhatsAppTemplateRequestSchema,
} from "../schemas/whatsapp-templates.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TPL = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const good = {
  name: "order_ready",
  language_code: "en",
  category: "utility",
  body: "Hi {{1}}, order {{2}}",
  examples: ["Ayesha", "A-17"],
};

describe("create template request", () => {
  it("accepts a good template, with and without placeholders", () => {
    expect(createWhatsAppTemplateRequestSchema.safeParse(good).success).toBe(true);
    expect(
      createWhatsAppTemplateRequestSchema.safeParse({ ...good, body: "Hello", examples: [] })
        .success,
    ).toBe(true);
    expect(
      createWhatsAppTemplateRequestSchema.safeParse({ ...good, language_code: "en_US" }).success,
    ).toBe(true);
  });

  it("refuses a bad name, language, category, placeholder order, example count, and extra keys", () => {
    for (const bad of [
      { ...good, name: "Order Ready" },
      { ...good, language_code: "english" },
      { ...good, category: "spam" },
      { ...good, body: "Hi {{2}}", examples: ["a"] },
      { ...good, examples: ["Ayesha"] },
      { ...good, body: "Hello", examples: ["extra"] },
      { ...good, status: "approved" },
      { ...good, shop_id: SHOP },
    ]) {
      expect(createWhatsAppTemplateRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(
        false,
      );
    }
  });
});

describe("send template request", () => {
  it("takes a template id, values and a request key, and nothing else", () => {
    const ok = { template_id: TPL, params: ["Ayesha"], idempotency_key: CONV };
    expect(sendWhatsAppTemplateRequestSchema.safeParse(ok).success).toBe(true);
    expect(sendWhatsAppTemplateRequestSchema.safeParse({ ...ok, params: [""] }).success).toBe(
      false,
    );
    expect(sendWhatsAppTemplateRequestSchema.safeParse({ ...ok, text: "free text" }).success).toBe(
      false,
    );
    expect(sendWhatsAppTemplateRequestSchema.safeParse({ ...ok, template_id: "x" }).success).toBe(
      false,
    );
  });
});

describe("template endpoints", () => {
  it("call the right paths", async () => {
    const seen: { method: string; url: string }[] = [];
    const fetchImpl = ((url: string, init?: RequestInit) => {
      seen.push({ method: init?.method ?? "GET", url });
      return Promise.resolve(
        new Response(JSON.stringify({ templates: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }) as unknown as typeof fetch;
    const client = createApiClient({
      baseUrl: "https://api.test",
      getAccessToken: () => Promise.resolve("t"),
      fetchImpl,
    });
    await listWhatsAppTemplates(client, SHOP);
    await createWhatsAppTemplate(client, SHOP, good as never);
    await syncWhatsAppTemplates(client, SHOP);
    await sendWhatsAppTemplate(client, SHOP, CONV, {
      template_id: TPL,
      params: [],
      idempotency_key: CONV,
    }).catch(() => undefined);
    expect(seen).toEqual([
      { method: "GET", url: `https://api.test/v1/shops/${SHOP}/whatsapp/templates` },
      { method: "POST", url: `https://api.test/v1/shops/${SHOP}/whatsapp/templates` },
      { method: "POST", url: `https://api.test/v1/shops/${SHOP}/whatsapp/templates/sync` },
      {
        method: "POST",
        url: `https://api.test/v1/shops/${SHOP}/whatsapp/conversations/${CONV}/template`,
      },
    ]);
  });
});
