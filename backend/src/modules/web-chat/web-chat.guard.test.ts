import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Text checks over the website chat of phase 21 (migration 19, token, service, routes, wiring). They fail when somebody lets a visitor
// pick a shop, skips the shared inbound door, leaks an internal id, or mounts the public routes behind (or without) the right limits.
const here = new URL("./", import.meta.url);
const src = (name: string) => readFileSync(new URL(name, here), "utf8");
const route = (name: string) =>
  readFileSync(new URL(`../../routes/${name}`, import.meta.url), "utf8");
const app = readFileSync(new URL("../../app.ts", import.meta.url), "utf8");
const config = readFileSync(new URL("../../config.ts", import.meta.url), "utf8");
const migrations = new URL("../../../../supabase/migrations/", import.meta.url);
const sql = readFileSync(
  new URL(readdirSync(migrations).find((f) => f.endsWith("_web_chat.sql")) as string, migrations),
  "utf8",
);

describe("migration 19", () => {
  it("adds one column and two functions, no table", () => {
    expect(sql).not.toMatch(/create table/i);
    expect(sql).toContain("add column web_chat_enabled boolean not null default false");
    expect((sql.match(/create function /g) ?? []).length).toBe(2);
  });

  it("both functions are security definer with an empty search path, callable by app_api only", () => {
    const defs = sql.match(/create function [\s\S]*?\n\$\$;/g) ?? [];
    expect(defs).toHaveLength(2);
    for (const d of defs) {
      expect(d).toContain("security definer");
      expect(d).toContain("set search_path = ''");
    }
    expect((sql.match(/revoke all on function .* from public;/g) ?? []).length).toBe(2);
    expect((sql.match(/grant execute on function .* to app_api;/g) ?? []).length).toBe(2);
    expect(sql).not.toMatch(/to (anon|authenticated|app_worker|public)\b/);
  });

  it("the lookup answers only for a well formed slug of an active shop with the widget on, and returns no owner or contact data", () => {
    const lookup = sql.slice(sql.indexOf("create function private.public_web_chat_shop"));
    expect(lookup).toContain("s.web_chat_enabled");
    expect(lookup).toContain("s.status = 'active'");
    expect(lookup).toContain("p_slug ~ '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$'");
    expect(lookup).toContain("returns table (shop_id uuid, name text, language text)");
  });

  it("the switch checks context, human actor, integrations.manage and the active status for turning on", () => {
    const sw = sql.slice(
      sql.indexOf("create function private.set_web_chat_enabled"),
      sql.indexOf("create function private.public_web_chat_shop"),
    );
    expect(sw).toContain("private.current_shop_id()");
    expect(sw).toContain("private.current_actor_type() <> 'user'");
    expect(sw).toContain("rp.permission_key = 'integrations.manage'");
    expect(sw).toContain("p_enabled and v_status <> 'active'");
  });
});

describe("visitor token", () => {
  const t = src("token.ts");
  it("is an HMAC bound to the shop, compared in constant time", () => {
    expect(t).toContain('createHmac("sha256"');
    expect(t).toContain("timingSafeEqual");
    expect(t).toContain("${shopId}");
    expect(t).not.toMatch(/console\.|logger/);
  });
});

describe("service", () => {
  const s = src("service.ts");
  it("finds the shop from the slug with a lookup that has no shop and no person, before anything else", () => {
    expect(s).toContain("tx.inJobTx(null, (q) => repo.resolveShop(q, slug))");
    expect(s.indexOf("await resolve(slug)")).toBeLessThan(
      s.indexOf("visitorOf(shop.shop_id, token)"),
    );
  });

  it("a message goes through the shared inbound door and nothing writes messages or customers directly", () => {
    expect(s).toContain("inbound.recordInbound(shop.shop_id");
    expect(s).toContain("channelKey: CHANNEL_KEY");
    expect(s).toContain('export const CHANNEL_KEY = "web_chat"');
    expect(s).not.toMatch(/insertMessage|insertIdentity|insertConversation|customers\.insert/);
  });

  it("the per shop cap is checked before the message is stored", () => {
    expect(s.indexOf("limiter.check(shopPolicy")).toBeGreaterThan(-1);
    expect(s.indexOf("limiter.check(shopPolicy")).toBeLessThan(s.indexOf("inbound.recordInbound"));
  });

  it("the visitor sees only id, from, text and time, and only plain text", () => {
    expect(s).toContain("{ id: m.id, from: m.direction");
    expect(s).toContain("m.text !== null");
    expect(s).not.toMatch(/customer_id|conversation_id|shop_id: /);
  });

  it("the merchant switch writes an audit entry in the same transaction and only for a real change", () => {
    expect(s).toContain('"web_chat.enable" : "web_chat.disable"');
    expect(s).toContain("if (previous !== body.enabled)");
  });
});

describe("routes and wiring", () => {
  const pub = route("public-web-chat.ts");
  it("the public router never looks at a profile, a membership or a shop id", () => {
    expect(pub).not.toMatch(
      /requireShop|requireAuth|getAuth|getShop|identity|req\.params\["shopId"\]|X-Shop-Id/i,
    );
  });

  it("every public route is limited, and the body is checked before the service is called", () => {
    const routes = [...pub.matchAll(/router\.(get|post)\("([^"]+)", (limits\.\w+)/g)];
    expect(routes).toHaveLength(4);
    for (const r of routes) expect(r[3]).toMatch(/^limits\.publicWebChat(Send)?$/);
    expect(pub).toMatch(/router\.post\("\/:slug\/messages", limits\.publicWebChatSend/);
    expect(pub.indexOf("publicChatSendRequestSchema.safeParse")).toBeLessThan(
      pub.indexOf("chat.send("),
    );
  });

  it("every answer goes through an allow list schema", () => {
    expect((pub.match(/Schema\.parse\(await chat\./g) ?? []).length).toBe(4);
  });

  it("the merchant router needs integrations.manage on both routes, before the shop limit", () => {
    const m = route("web-chat.ts");
    expect(
      (m.match(/requireShop\(identity, "integrations\.manage"\), limits\.shop/g) ?? []).length,
    ).toBe(2);
  });

  it("app.ts mounts the public chat before the signed-in router", () => {
    expect(app.indexOf('app.use("/v1/public/chat"')).toBeGreaterThan(-1);
    expect(app.indexOf('app.use("/v1/public/chat"')).toBeLessThan(app.indexOf("const verify ="));
    expect(app).toContain('api.use("/shops/:shopId/web-chat"');
  });

  it("the token secret is at least 32 characters and is never defaulted", () => {
    expect(config).toMatch(
      /WEB_CHAT_TOKEN_SECRET: emptyToUndefined\(z\.string\(\)\.min\(32\)\.optional\(\)\)/,
    );
  });
});
