import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createApiClient } from "../api/client.js";
import { connectWhatsApp, getWhatsAppConnection } from "../api/whatsapp-endpoints.js";
import { en } from "../i18n/resources/en.js";
import { ur } from "../i18n/resources/ur.js";
import { NAV_ITEMS } from "../navigation/nav.js";
import {
  connectWhatsAppRequestSchema,
  whatsAppConnectionStateSchema,
} from "../schemas/whatsapp.js";

const root = new URL("../../../", import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, root), "utf8");
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("whatsapp connection schemas", () => {
  it("the connect request takes a code and two numeric ids and nothing else", () => {
    expect(
      connectWhatsAppRequestSchema.safeParse({ code: "c", waba_id: "123", phone_number_id: "456" })
        .success,
    ).toBe(true);
    for (const bad of [
      { code: "", waba_id: "123", phone_number_id: "456" },
      { code: "c", waba_id: "12a", phone_number_id: "456" },
      { code: "c", waba_id: "123", phone_number_id: "../456" },
      { code: "c", waba_id: "123", phone_number_id: "456", shop_id: SHOP },
      { code: "c", waba_id: "123", phone_number_id: "456", access_token: "x" },
    ]) {
      expect(connectWhatsAppRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("the state has no place for a token", () => {
    const ok = whatsAppConnectionStateSchema.parse({
      configured: false,
      signup: null,
      accounts: [
        {
          id: SHOP,
          status: "connected",
          phone: null,
          name: null,
          last_error: null,
          access_token: "x",
        },
      ],
    });
    expect(JSON.stringify(ok)).not.toContain("access_token");
  });
});

describe("whatsapp connection endpoints", () => {
  it("call the right paths", async () => {
    const seen: { method: string; url: string }[] = [];
    const fetchImpl = ((url: string, init?: RequestInit) => {
      seen.push({ method: init?.method ?? "GET", url });
      return Promise.resolve(
        new Response(JSON.stringify({ configured: false, signup: null, accounts: [] }), {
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
    await getWhatsAppConnection(client, SHOP);
    await connectWhatsApp(client, SHOP, { code: "c", waba_id: "1", phone_number_id: "2" });
    expect(seen).toEqual([
      { method: "GET", url: `https://api.test/v1/shops/${SHOP}/whatsapp` },
      { method: "POST", url: `https://api.test/v1/shops/${SHOP}/whatsapp/connect` },
    ]);
  });
});

describe("whatsapp places and texts", () => {
  it("the place is on web and mobile and needs integrations.manage", () => {
    const item = NAV_ITEMS.find((i) => i.key === "whatsapp");
    expect(item).toMatchObject({
      permission: "integrations.manage",
      available: true,
      platforms: ["web", "mobile"],
      phase: "22B",
    });
  });

  it("English and Urdu have the same keys, and the error codes of the connection have a text in both", () => {
    const keys = (o: unknown, p = ""): string[] =>
      typeof o === "object" && o !== null
        ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}${k}.`))
        : [p];
    expect(keys((ur as Record<string, unknown>)["whatsapp"]).sort()).toEqual(
      keys((en as Record<string, unknown>)["whatsapp"]).sort(),
    );
    for (const code of [
      "whatsapp_not_configured",
      "whatsapp_number_not_found",
      "whatsapp_rejected",
      "whatsapp_unavailable",
      "whatsapp_number_taken",
    ]) {
      expect(JSON.stringify(en), code).toContain(`"${code}":`);
      expect(JSON.stringify(ur), code).toContain(`"${code}":`);
    }
  });
});

describe("whatsapp screens", () => {
  const web = read("frontend/app/whatsapp-panel.tsx");
  const mobile = read("mobile/src/components/whatsapp-panel.tsx");

  it("the web panel only trusts messages from facebook.com and keeps nothing secret in the browser", () => {
    expect(web).toContain("fromFacebook(event.origin)");
    expect(web).not.toMatch(/localStorage|sessionStorage|document\.cookie/);
    expect(web).toContain("WA_EMBEDDED_SIGNUP");
  });

  it("the mobile panel only reads (connecting is a web page)", () => {
    expect(mobile).not.toMatch(/useConnectWhatsApp|\.mutate\(/);
    expect(mobile).toContain("whatsapp.mobileNote");
    expect(read("mobile/src/components/mobile-shell.tsx")).toContain('current === "whatsapp"');
  });
});
