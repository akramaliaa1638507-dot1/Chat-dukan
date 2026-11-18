import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROUTES } from "../../isolation/registry.js";

/** Plain text checks over the files of phase 22B. They fail when somebody weakens a rule without saying so. */
const src = new URL("../../", import.meta.url);
const root = new URL("../../../../", import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, src), "utf8");
const own = readdirSync(new URL("modules/whatsapp-connection/", src)).filter(
  (f) => f.endsWith(".ts") && !f.endsWith(".test.ts"),
);

describe("whatsapp connection (phase 22B)", () => {
  it("both routes need integrations.manage and are in the isolation registry", () => {
    const mine = ROUTES.filter((r) => r.file === "whatsapp-connection.ts");
    expect(mine.map((r) => `${r.method} ${r.path}`).sort()).toEqual(["GET /", "POST /connect"]);
    for (const r of mine) {
      expect(r.mount).toBe("/v1/shops/:shopId/whatsapp");
      expect(r.permission).toBe("integrations.manage");
    }
    const route = read("routes/whatsapp-connection.ts");
    expect(route.match(/requireShop\(identity, "integrations\.manage"\)/g)).toHaveLength(2);
    expect(route).toContain("connectWhatsAppRequestSchema.safeParse(req.body)");
  });

  it("the token and the app secret are never logged, audited or put in an error", () => {
    for (const f of own) {
      const text = read(`modules/whatsapp-connection/${f}`);
      expect(text, f).not.toMatch(/console\.|logger\.|\.log\(/);
    }
    const service = read("modules/whatsapp-connection/service.ts");
    expect(service).not.toMatch(/appSecret|client_secret/);
    expect(service).not.toMatch(/after: \{[^}]*token/);
    // The token goes to the credential store and nowhere else.
    expect(service.match(/credentials\.put\(/g)).toHaveLength(1);
  });

  it("the app secret is used by the graph client only", () => {
    expect(read("modules/whatsapp-connection/graph.ts")).toContain("client_secret");
    expect(read("routes/whatsapp-connection.ts")).not.toMatch(/secret/i);
  });

  it("the Graph version is never written in the code, only read from the environment", () => {
    expect(read("modules/whatsapp-connection/graph.ts")).not.toMatch(/graph\.facebook\.com\/v\d/);
    expect(read("config.ts")).toContain("META_GRAPH_VERSION");
  });

  it("migration 20 makes a WhatsApp number belong to one shop at a time", () => {
    const sql = readFileSync(
      new URL("supabase/migrations/20261117120000_whatsapp_number_unique.sql", root),
      "utf8",
    );
    expect(sql).toMatch(/create unique index integration_accounts_whatsapp_number_key/);
    expect(sql).toMatch(/provider_key = 'whatsapp'/);
    expect(sql).toMatch(/status in \('pending', 'connected', 'error'\)/);
  });

  it("the new variables are documented and never given a value", () => {
    const env = read("../.env.example");
    for (const k of ["META_APP_ID", "META_EMBEDDED_SIGNUP_CONFIG_ID", "META_GRAPH_VERSION"])
      expect(env).toMatch(new RegExp(`^${k}=$`, "m"));
  });
});
