import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { PERMISSIONS, problemSchema } from "@chatdukan/shared";
import { createApp } from "../app.js";
import { DEFAULT_POLICIES } from "../ratelimit/policy.js";
import type { Policies } from "../ratelimit/policy.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import { FakeAuditStore } from "../test-support/fake-audit-store.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";
import { FakePrivacyEnv } from "../test-support/fake-privacy.js";
import { createPrivacyService, privacyHandlers } from "../modules/privacy/index.js";
import { createOnboardingService } from "../modules/onboarding/index.js";
import { FakeOnboardingRepo } from "../test-support/fake-onboarding.js";
import { FakeSettingsRepo } from "../test-support/fake-settings.js";
import { createSettingsService } from "../modules/settings/index.js";
import { createCatalogRegistryService, createCatalogService } from "../modules/catalog/index.js";
import { FakeCatalogRegistry, FakeCatalogRepo } from "../test-support/fake-catalog.js";
import { createInventoryService } from "../modules/inventory/index.js";
import { FakeInventoryRepo } from "../test-support/fake-inventory.js";
import { FakeChat } from "../test-support/fake-chat.js";
import { createCustomersService } from "../modules/customers/index.js";
import { createConversationsService } from "../modules/conversations/index.js";
import { FakeCatalogPublishing } from "../test-support/fake-public-catalog.js";
import { FakeWebChat } from "../test-support/fake-web-chat.js";
import { FakeWhatsAppAccounts } from "../test-support/fake-whatsapp-connection.js";
import { createWhatsAppConnectionService } from "../modules/whatsapp-connection/service.js";
import { createWhatsAppTemplatesService } from "../modules/whatsapp-templates/service.js";
import { FakeTemplates } from "../test-support/fake-whatsapp-templates.js";
import { createNotificationsService } from "../modules/notifications/service.js";
import { FakeNotifications } from "../test-support/fake-notifications.js";
import { createWebChatPageService } from "../modules/web-chat/service.js";
import { createCatalogPageService, createPublicCatalogService } from "../modules/public-catalog/service.js";
import { createAssistantService } from "../modules/ai/assistant/service.js";
import { createMemoryService } from "../modules/ai/memory/service.js";
import { FakeMemoryRepo } from "../test-support/fake-memory.js";
import { FakeAssistantRepo } from "../test-support/fake-assistant.js";
import { ROUTES } from "./registry.js";
import type { RouteEntry } from "./registry.js";

// The API part of the isolation suite. It is driven by the registry: every route classified as "shop" gets
// the same attack matrix, every "user" route is checked for leaks, every "public" route for shop data.
const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER_AB = "11111111-1111-4111-8111-111111111111"; // owner of shop A and shop B
const STAFF_A = "22222222-2222-4222-8222-222222222222"; // staff in shop A: shop.read only
const OWNER_C = "33333333-3333-4333-8333-333333333333"; // owner of shop C only
const NOBODY = "44444444-4444-4444-8444-444444444444"; // no shop
const SHOP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SHOP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SHOP_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const UNKNOWN = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const PRODUCT_ID = "ffffffff-ffff-4fff-8fff-ffffffffffff"; // the same product id exists in shop A and in shop B
const VARIANT_ID = "99999999-9999-4999-8999-999999999999"; // the same variant id exists in shop A and in shop B (inventory)
const CUSTOMER_ID = "88888888-8888-4888-8888-888888888888"; // the same customer id exists in shop A and in shop B (phase 19)
const THREAD_ID = "66666666-6666-4666-8666-666666666666"; // the same assistant thread id exists in shop A and in shop B, for the same person (phase 33B-2)
const CONVERSATION_ID = "77777777-7777-4777-8777-777777777777"; // the same conversation id exists in shop A and in shop B (phase 19)

const WIDE_POLICIES = Object.fromEntries(Object.entries(DEFAULT_POLICIES).map(([key, policy]) => [key, { ...policy, limit: 100_000 }])) as unknown as Policies;

let app: ReturnType<typeof createApp>;
let ids: FakeIdentityStore;
let audit: FakeAuditStore;
let privacyEnv: FakePrivacyEnv;
let publishing: FakeCatalogPublishing;
const REQUEST_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
let sign: (sub: string) => Promise<string>;

const urlOf = (r: RouteEntry, shopId: string) => `${r.mount}${r.path === "/" ? "" : r.path}`.replace(":shopId", shopId).replace(":requestId", REQUEST_ID).replace(":productId", PRODUCT_ID).replace(":variantId", VARIANT_ID).replace(":customerId", CUSTOMER_ID).replace(":conversationId", CONVERSATION_ID).replace(":categoryKey", "clothing").replace(":threadId", THREAD_ID).replace(":exceptionId", THREAD_ID);
// These routes have no fake service in this file (they answer 503, 404 or 422 to the owner). The sign-in, stranger (404) and missing-permission (403)
// checks run for them; the "owner reads it" and "shop A and B stay apart" checks do NOT yet.
const NOT_WIRED = new Set(["cashflow", "ai/prompts", "ai/proposals", "ai/assistant-setup", "ai/recommendations", "ai/limits", "ai/followups", "ai/notes", "telegram", "shopify", "woocommerce", "google-sheets", "email-address", "sms", "billing", "meta-chat", "ai/customer-chat", "support-access", "courier", "deliveries", "orders", "payments", "refunds", "returns"].map((x) => `/v1/shops/:shopId/${x}`));

const call = async (user: string | null, url: string) => {
  const req = request(app).get(url);
  return user ? req.set("Authorization", `Bearer ${await sign(user)}`) : req;
};

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "ES256", use: "sig" };
  ids = new FakeIdentityStore();
  ids.addMembership(OWNER_AB, ids.makeShop(SHOP_A, "Alpha"), "owner", PERMISSIONS);
  ids.addMembership(OWNER_AB, ids.makeShop(SHOP_B, "Bravo"), "owner", PERMISSIONS);
  ids.addMembership(STAFF_A, ids.makeShop(SHOP_A, "Alpha"), "staff", ["shop.read"]);
  ids.addMembership(OWNER_C, ids.makeShop(SHOP_C, "Charlie"), "owner", PERMISSIONS);
  audit = new FakeAuditStore();
  privacyEnv = new FakePrivacyEnv();
  for (const shop of [SHOP_A, SHOP_B]) {
    // one request with the SAME id in both shops: each shop must only ever see its own
    await privacyEnv.repo.insertRequest({ query: () => Promise.reject(new Error("unused")) }, { shopId: shop, type: "export", customerId: shop, requestedBy: OWNER_AB });
    privacyEnv.requests[privacyEnv.requests.length - 1]!.id = REQUEST_ID;
  }
  const catalogRepo = new FakeCatalogRepo(privacyEnv);
  const catalogRegistry = new FakeCatalogRegistry();
  catalogRepo.seed(SHOP_A, PRODUCT_ID, "Alpha product");
  catalogRepo.seed(SHOP_B, PRODUCT_ID, "Bravo product");
  const inventoryRepo = new FakeInventoryRepo(privacyEnv);
  inventoryRepo.seedVariant(SHOP_A, VARIANT_ID, { product_name: "Alpha item" });
  inventoryRepo.seedVariant(SHOP_B, VARIANT_ID, { product_name: "Bravo item" });
  const chat = new FakeChat(privacyEnv);
  for (const [shop, name] of [[SHOP_A, "Alpha buyer"], [SHOP_B, "Bravo buyer"]] as const) {
    chat.seedCustomer(shop, CUSTOMER_ID, { display_name: name, phone_e164: shop === SHOP_A ? "+923001110000" : "+923002220000" });
    chat.seedConversation(shop, CONVERSATION_ID, CUSTOMER_ID);
    chat.seedMessage(shop, CONVERSATION_ID, { text: `${name} says hello` });
  }
  // Public catalog page: A and B have it on (and the SAME product id), C has it off.
  publishing = new FakeCatalogPublishing(privacyEnv);
  publishing.seedShop(SHOP_A, "alpha-store", { name: "Alpha", enabled: true });
  publishing.seedShop(SHOP_B, "bravo-store", { name: "Bravo", enabled: true });
  publishing.seedShop(SHOP_C, "charlie-store", { name: "Charlie", enabled: false });
  publishing.seedProduct(SHOP_A, PRODUCT_ID, { name: "Alpha shirt" });
  publishing.seedProduct(SHOP_B, PRODUCT_ID, { name: "Bravo shirt" });
  publishing.seedProduct(SHOP_C, PRODUCT_ID, { name: "Charlie secret" });
  // Website chat switch (phase 21): A and B have a widget, C does not.
  const webChat = new FakeWebChat(privacyEnv);
  webChat.seedShop(SHOP_A, "alpha-store", { name: "Alpha", enabled: true });
  webChat.seedShop(SHOP_B, "bravo-store", { name: "Bravo", enabled: true });
  webChat.seedShop(SHOP_C, "charlie-store", { name: "Charlie", enabled: false });
  // Assistant threads (phase 33B-2): one thread per shop with the SAME id, both owned by OWNER_AB.
  const assistantRepo = new FakeAssistantRepo();
  for (const shop of [SHOP_A, SHOP_B]) {
    assistantRepo.setAgent(shop, "active");
    assistantRepo.threads.push({ id: THREAD_ID, shopId: shop, userId: OWNER_AB, title: null, status: "open", createdAt: "2026-12-01T10:00:00.000Z" });
    assistantRepo.seedMessage(shop, THREAD_ID, "user", `${shop === SHOP_A ? "Alpha" : "Bravo"} private question`);
  }
  // Assistant memory (phase 33B-3c): one item per shop, with different text.
  const memoryRepo = new FakeMemoryRepo();
  memoryRepo.seed(SHOP_A, "business_fact", "Alpha closing rule");
  memoryRepo.seed(SHOP_B, "business_fact", "Bravo closing rule");
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    // One person calls every route here, far above the real limits (those are tested in ratelimit/). EVERY policy is raised, also
    // `authFailures`: the "needs a sign-in" checks send one refused request per route, and the registry has more than 100 GET routes.
    rateLimitPolicies: WIDE_POLICIES,
    tokenVerifier: createJwksVerifier({ getKey: createLocalJWKSet({ keys: [jwk] }), issuer: ISSUER }),
    identityStore: ids,
    auditStore: audit,
    memoryService: createMemoryService({ tx: privacyEnv.tx, repo: memoryRepo }),
    assistantService: createAssistantService({ tx: privacyEnv.tx, repo: assistantRepo, outbox: { enqueue: () => Promise.resolve({ id: "e", inserted: true }) } }),
    onboardingService: createOnboardingService({ tx: privacyEnv.tx, repo: new FakeOnboardingRepo(privacyEnv), privacyRepo: privacyEnv.repo, settingsRepo: new FakeSettingsRepo(privacyEnv) }),
    catalogService: createCatalogService({ tx: privacyEnv.tx, repo: catalogRepo, registry: catalogRegistry }),
    catalogRegistryService: createCatalogRegistryService({ tx: privacyEnv.tx, registry: catalogRegistry }),
    inventoryService: createInventoryService({ tx: privacyEnv.tx, repo: inventoryRepo }),
    customersService: createCustomersService({ tx: privacyEnv.tx, repo: chat.customersRepo }),
    conversationsService: createConversationsService({ tx: privacyEnv.tx, repo: chat.conversationsRepo }),
    publicCatalogService: createPublicCatalogService({ tx: privacyEnv.tx, repo: publishing }),
    catalogPageService: createCatalogPageService({ tx: privacyEnv.tx, repo: publishing }),
    webChatPageService: createWebChatPageService({ tx: privacyEnv.tx, repo: webChat }),
    notificationsService: createNotificationsService({ tx: privacyEnv.tx, repo: new FakeNotifications(privacyEnv) }),
    whatsappTemplatesService: createWhatsAppTemplatesService({ tx: privacyEnv.tx, repo: new FakeTemplates(privacyEnv), accounts: new FakeWhatsAppAccounts(privacyEnv), graph: null, credentials: null }),
    whatsappConnectionService: createWhatsAppConnectionService({ tx: privacyEnv.tx, repo: new FakeWhatsAppAccounts(privacyEnv), graph: null, credentials: null, signup: null }),
    settingsService: createSettingsService({ tx: privacyEnv.tx, repo: new FakeSettingsRepo(privacyEnv) }),
    // The two reads go through a shop transaction, so the two-shop check can see which shop was read.
    logisticsAdviceService: {
      enabled: (userId, shopId) => privacyEnv.tx.inShopTx(userId, shopId, async () => false),
      advice: (userId, shopId) => privacyEnv.tx.inShopTx(userId, shopId, async () => null),
      setEnabled: async () => undefined, ask: async () => "asked", runEnded: async () => false,
    },
    privacyService: createPrivacyService({ tx: privacyEnv.tx, repo: privacyEnv.repo, handlers: privacyHandlers, customers: privacyEnv.directory }),
  });
  sign = (sub) =>
    new SignJWT({ role: "authenticated", email: "a@example.com" })
      .setProtectedHeader({ alg: "ES256", kid: "k1" })
      .setIssuedAt()
      .setIssuer(ISSUER)
      .setAudience("authenticated")
      .setExpirationTime("5m")
      .setSubject(sub)
      .sign(privateKey);
});

describe("every shop route (from the registry)", () => {
  for (const r of ROUTES.filter((x) => x.scope === "shop" && x.method === "GET")) {
    describe(`${r.method} ${r.mount}${r.path}`, () => {
      it("needs a sign-in", async () => {
        expect((await call(null, urlOf(r, SHOP_A))).status).toBe(401);
      });

      it("answers the same 404 for a stranger, an unknown shop and a malformed id", async () => {
        const a = await call(OWNER_C, urlOf(r, SHOP_A)); // real shop, not a member
        const b = await call(OWNER_C, urlOf(r, UNKNOWN)); // shop that does not exist
        const c = await call(OWNER_C, urlOf(r, "not-a-uuid"));
        const d = await call(NOBODY, urlOf(r, SHOP_A));
        for (const res of [a, b, c, d]) {
          expect(res.status).toBe(404);
          const p = problemSchema.parse(res.body);
          expect(p.code).toBe("not_found");
        }
        expect({ ...a.body, request_id: "" }).toEqual({ ...b.body, request_id: "" });
        expect({ ...a.body, request_id: "" }).toEqual({ ...c.body, request_id: "" });
      });

      it("never leaks another shop's data in a refusal", async () => {
        const res = await call(OWNER_C, urlOf(r, SHOP_A));
        expect(JSON.stringify(res.body)).not.toMatch(/Alpha|Bravo|alpha|bravo/);
      });

      it("refuses a member who lacks the permission (403), answers one who has it", async () => {
        const staff = await call(STAFF_A, urlOf(r, SHOP_A));
        if (r.permission === "shop.read") expect(staff.status).toBe(200);
        else expect(staff.status).toBe(403);
        const owner = (await call(OWNER_AB, urlOf(r, SHOP_A))).status;
        if (NOT_WIRED.has(r.mount)) expect([401, 403]).not.toContain(owner);
        else expect(owner).toBe(200);
      });

      it.skipIf(NOT_WIRED.has(r.mount))("a member of A and B reads each shop on its own", async () => {
        audit.calls.length = 0;
        ids.scopedReads.length = 0;
        privacyEnv.contexts.length = 0;
        const a = await call(OWNER_AB, urlOf(r, SHOP_A));
        const b = await call(OWNER_AB, urlOf(r, SHOP_B));
        expect(a.status).toBe(200);
        expect(b.status).toBe(200);
        const seen = [...audit.calls.map((c) => c.shopId), ...ids.scopedReads, ...privacyEnv.contexts.map((c) => c.shopId)];
        expect(seen).toEqual([SHOP_A, SHOP_B]);
        if (r.mount === "/v1/shops") {
          expect(a.body.name).toBe("Alpha");
          expect(b.body.name).toBe("Bravo");
        }
      });
    });
  }
});

describe("every user route (from the registry)", () => {
  it("GET /v1/me/shops lists only the caller's shops", async () => {
    const names = async (u: string) => ((await call(u, "/v1/me/shops")).body.shops as { name: string }[]).map((s) => s.name).sort();
    expect(await names(OWNER_AB)).toEqual(["Alpha", "Bravo"]);
    expect(await names(STAFF_A)).toEqual(["Alpha"]);
    expect(await names(OWNER_C)).toEqual(["Charlie"]);
    expect(await names(NOBODY)).toEqual([]);
  });

  it("every user route refuses a request without a sign-in", async () => {
    for (const r of ROUTES.filter((x) => x.scope === "user" && x.method === "GET")) {
      expect((await call(null, urlOf(r, SHOP_A))).status, r.path).toBe(401);
    }
  });
});

describe("every public route (from the registry)", () => {
  it("answers without a sign-in and carries no shop or person data", async () => {
    for (const r of ROUTES.filter((x) => x.scope === "public")) {
      const res = await call(null, urlOf(r, SHOP_A));
      expect(res.status, r.path).toBe(200);
      const text = JSON.stringify(res.body);
      for (const needle of [SHOP_A, SHOP_B, SHOP_C, "Alpha", "Bravo", "Charlie", "@"]) expect(text, r.path).not.toContain(needle);
    }
  });
});

describe("every public_shop route (from the registry)", () => {
  const slugUrl = (r: RouteEntry, slug: string) => `${r.mount}${r.path.replace(":slug", slug)}`;
  const same = (x: { body: Record<string, unknown> }, y: { body: Record<string, unknown> }) => expect({ ...x.body, request_id: "" }).toEqual({ ...y.body, request_id: "" });

  for (const r of ROUTES.filter((x) => x.scope === "public_shop")) {
    describe(`${r.method} ${r.mount}${r.path}`, () => {
      it("answers without a sign-in, each slug with its own shop's data only (same product id in both shops)", async () => {
        const a = await call(null, slugUrl(r, "alpha-store"));
        const b = await call(null, slugUrl(r, "bravo-store"));
        expect([a.status, b.status]).toEqual([200, 200]);
        expect(a.body.products.map((p: { name: string }) => p.name)).toEqual(["Alpha shirt"]);
        expect(b.body.products.map((p: { name: string }) => p.name)).toEqual(["Bravo shirt"]);
        expect(JSON.stringify(a.body)).not.toMatch(/Bravo|bravo/);
        expect(JSON.stringify(b.body)).not.toMatch(/Alpha|alpha-shirt/);
      });

      it("never carries a shop id, a person or a private value", async () => {
        const res = await call(null, slugUrl(r, "alpha-store"));
        const text = JSON.stringify(res.body);
        for (const needle of [SHOP_A, SHOP_B, SHOP_C, OWNER_AB, OWNER_C, "@", "SKU-SECRET", "SECRET-BRAND", "on_hand", "created_by"]) expect(text, needle).not.toContain(needle);
      });

      it("a page that is off, an unknown slug and a malformed slug are the same 404, with nothing of the shop in it", async () => {
        const off = await call(null, slugUrl(r, "charlie-store"));
        const unknown = await call(null, slugUrl(r, "no-such-store"));
        const malformed = await call(null, slugUrl(r, "Not%20A%20Slug"));
        for (const res of [off, unknown, malformed]) expect(res.status).toBe(404);
        same(off, unknown);
        same(malformed, unknown);
        expect(JSON.stringify(off.body)).not.toMatch(/Charlie|charlie|secret/);
      });

      it("a suspended shop disappears and the owner turning the page off removes it, with nothing else touched", async () => {
        publishing.shop(SHOP_B).status = "suspended";
        expect((await call(null, slugUrl(r, "bravo-store"))).status).toBe(404);
        expect((await call(null, slugUrl(r, "alpha-store"))).status).toBe(200);
        publishing.shop(SHOP_B).status = "active";
        expect((await call(OWNER_AB, `/v1/shops/${SHOP_A}/catalog-page`)).status).toBe(200);
        await request(app).put(`/v1/shops/${SHOP_A}/catalog-page`).set("Authorization", `Bearer ${await sign(OWNER_AB)}`).send({ enabled: false });
        expect((await call(null, slugUrl(r, "alpha-store"))).status).toBe(404);
        expect((await call(null, slugUrl(r, "bravo-store"))).status).toBe(200);
      });

      it("a member of one shop cannot use a header, a token or a query to read another shop's page", async () => {
        const token = await sign(OWNER_C);
        const res = await request(app).get(slugUrl(r, "charlie-store")).set("Authorization", `Bearer ${token}`).set("X-Shop-Id", SHOP_C);
        expect(res.status).toBe(404); // OWNER_C's own page is off: the token changes nothing
        const viaQuery = await request(app).get(`${slugUrl(r, "alpha-store")}?shop_id=${SHOP_C}`);
        expect(viaQuery.status).toBe(422);
      });

      it("reads as the system under the shop the lookup found, never as a person", async () => {
        privacyEnv.contexts.length = 0;
        await call(null, slugUrl(r, "bravo-store"));
        expect(privacyEnv.contexts).toEqual([
          { kind: "job", userId: null, shopId: null },
          { kind: "job", userId: null, shopId: SHOP_B },
        ]);
      });
    });
  }
});

describe("tenant switching attempts", () => {
  it("a shop id in a header, query or body is ignored (only the verified membership decides)", async () => {
    audit.calls.length = 0;
    const token = `Bearer ${await sign(OWNER_AB)}`;
    await request(app)
      .get(`/v1/shops/${SHOP_A}/audit?shop_id=${SHOP_B}&shopId=${SHOP_B}`)
      .set("Authorization", token)
      .set("X-Shop-Id", SHOP_B)
      .set("X-Tenant-Id", SHOP_B);
    expect(audit.calls.map((c) => c.shopId)).toEqual([SHOP_A]);
  });
});
