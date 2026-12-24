import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_POLICIES } from "../ratelimit/policy.js";
import type { Policies } from "../ratelimit/policy.js";
import { createApp } from "../app.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import { FakePrivacyEnv } from "../test-support/fake-privacy.js";
import {
  FakeWebhookInbox,
  FakeWebhookSecrets,
  TEST_SECRET,
  signedTestHook,
  testAccountProvider,
  testAppProvider,
} from "../test-support/fake-webhooks.js";
import { WebhookRegistry } from "../webhooks/registry.js";
import { createWebhookIngestService } from "../webhooks/service.js";

const SHOP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SHOP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

let env: FakePrivacyEnv;
let inbox: FakeWebhookInbox;
let secrets: FakeWebhookSecrets;

function makeApp(over: Partial<Policies> = {}) {
  const ingest = createWebhookIngestService({
    tx: env.tx,
    repo: inbox,
    registry: new WebhookRegistry().register(testAppProvider).register(testAccountProvider),
    secrets,
    now: () => Date.now(),
  });
  return createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    webhookIngestService: ingest,
    rateLimitPolicies: { ...DEFAULT_POLICIES, ...over },
  });
}

let app: ReturnType<typeof createApp>;
beforeEach(() => {
  env = new FakePrivacyEnv();
  inbox = new FakeWebhookInbox(env);
  secrets = new FakeWebhookSecrets();
  inbox.addAccount({
    id: "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1",
    shop_id: SHOP_A,
    provider_key: "test_hook",
    external_account_id: "EXT-A",
  });
  inbox.addAccount({
    id: "b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1",
    shop_id: SHOP_B,
    provider_key: "test_hook",
    external_account_id: "EXT-B",
  });
  app = makeApp();
});

const post = (
  path: string,
  req: { headers: Record<string, string>; body: string },
  contentType = "application/json",
) => request(app).post(path).set(req.headers).set("Content-Type", contentType).send(req.body);

describe("POST /webhooks/:provider", () => {
  it("stores a correctly signed event BEFORE it answers 200, and the answer carries nothing about the shop", async () => {
    const res = await post(
      "/webhooks/test_hook",
      signedTestHook(JSON.stringify({ id: "e1", type: "message", account: "EXT-A" })),
    );
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(inbox.eventByDedupe("e1")).toMatchObject({ shop_id: SHOP_A, status: "accepted" });
    expect(JSON.stringify(res.body)).not.toContain(SHOP_A);
  });

  it("verifies the exact bytes received: odd spacing, unicode and key order are kept, so the signature still matches", async () => {
    const body =
      '{ "type" :"message",\n  "account":"EXT-B", "text":"caf\u00e9 \u0627\u0631\u062f\u0648 \ud83d\ude00", "id":"e-odd" }';
    const res = await post("/webhooks/test_hook", signedTestHook(body));
    expect(res.status).toBe(200);
    expect(inbox.eventByDedupe("e-odd")?.shop_id).toBe(SHOP_B);
  });

  it("does not care which content type the provider uses", async () => {
    for (const [i, type] of [
      "application/json",
      "text/plain",
      "application/x-www-form-urlencoded",
      "application/octet-stream",
    ].entries()) {
      const res = await post(
        "/webhooks/test_hook",
        signedTestHook(JSON.stringify({ id: `ct-${i}`, type: "m", account: "EXT-A" })),
        type,
      );
      expect(res.status, type).toBe(200);
    }
    expect(inbox.events).toHaveLength(4);
  });

  it("a duplicate delivery gets 200 as well and adds nothing", async () => {
    const req = signedTestHook(JSON.stringify({ id: "dup", type: "m", account: "EXT-A" }));
    expect((await post("/webhooks/test_hook", req)).status).toBe(200);
    expect((await post("/webhooks/test_hook", req)).status).toBe(200);
    expect(inbox.events).toHaveLength(1);
  });

  it("an event for an unknown account gets 200 too (so the provider stops retrying) and is kept unresolved", async () => {
    const res = await post(
      "/webhooks/test_hook",
      signedTestHook(JSON.stringify({ id: "u1", type: "m", account: "EXT-NOBODY" })),
    );
    expect(res.status).toBe(200);
    expect(inbox.eventByDedupe("u1")?.shop_id).toBeNull();
  });

  it("refuses a bad signature with 401 and a problem body, stores nothing, and says nothing about why", async () => {
    const res = await post(
      "/webhooks/test_hook",
      signedTestHook(JSON.stringify({ id: "e1", type: "m", account: "EXT-A" }), {
        secret: "another-secret-0123456",
      }),
    );
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("invalid_signature");
    expect(res.headers["content-type"]).toMatch(/problem\+json|json/);
    expect(JSON.stringify(res.body)).not.toMatch(/secret|stale|timestamp|account|EXT-A/i);
    expect(inbox.events).toHaveLength(0);
  });

  it("refuses an old valid request (replay) and a request with no signature at all", async () => {
    const old = signedTestHook(JSON.stringify({ id: "e1", type: "m", account: "EXT-A" }), {
      at: Math.floor(Date.now() / 1000) - 3600,
    });
    expect((await post("/webhooks/test_hook", old)).status).toBe(401);
    expect(
      (
        await request(app)
          .post("/webhooks/test_hook")
          .set("Content-Type", "application/json")
          .send('{"id":"x"}')
      ).status,
    ).toBe(401);
    expect((await request(app).post("/webhooks/test_hook")).status).toBe(401);
    expect(inbox.events).toHaveLength(0);
  });

  it("unknown provider is 404; a shop id or a token in the request changes nothing", async () => {
    expect((await post("/webhooks/no_such_provider", signedTestHook("{}"))).status).toBe(404);
    const req = signedTestHook(JSON.stringify({ id: "e1", type: "m", account: "EXT-A" }));
    const res = await request(app)
      .post("/webhooks/test_hook?shop_id=" + SHOP_B)
      .set(req.headers)
      .set("X-Shop-Id", SHOP_B)
      .set("Authorization", "Bearer whatever")
      .set("Content-Type", "application/json")
      .send(req.body);
    expect(res.status).toBe(200);
    expect(inbox.eventByDedupe("e1")?.shop_id).toBe(SHOP_A); // the shop comes from the signed body's account, never from the request
  });

  it("answers 413 for a body over the read limit (1 MiB) and over the provider's own limit, and stores nothing", async () => {
    const huge = signedTestHook("x".repeat(1024 * 1024 + 10));
    expect((await post("/webhooks/test_hook", huge)).status).toBe(413);
    const big = signedTestHook(
      JSON.stringify({ id: "e1", type: "m", account: "EXT-A", pad: "x".repeat(5000) }),
    );
    expect((await post("/webhooks/test_hook", big)).status).toBe(413);
    expect(inbox.events).toHaveLength(0);
  });

  it("a signed body that cannot be read is 400 and is not stored", async () => {
    expect((await post("/webhooks/test_hook", signedTestHook("not json"))).status).toBe(400);
    expect(inbox.events).toHaveLength(0);
  });

  it("is not under /v1: the signed-in rules do not apply and /v1 does not serve it", async () => {
    expect((await request(app).post("/v1/webhooks/test_hook").send({})).status).not.toBe(200);
  });
});

describe("limits", () => {
  it("the global per-IP limit does not apply to webhooks, but still applies to the rest of the API", async () => {
    app = makeApp({ ip: { name: "ip", limit: 2, windowMs: 60_000 } });
    for (let i = 0; i < 8; i += 1) {
      const res = await post(
        "/webhooks/test_hook",
        signedTestHook(JSON.stringify({ id: `burst-${i}`, type: "m", account: "EXT-A" })),
      );
      expect(res.status, String(i)).toBe(200);
    }
    expect(inbox.events).toHaveLength(8);
    expect((await request(app).get("/v1/config/countries")).status).toBe(200);
    expect((await request(app).get("/v1/config/countries")).status).toBe(200);
    expect((await request(app).get("/v1/config/countries")).status).toBe(429);
  });

  it("forged requests use up the sender's failure budget and then get 429, before any body is read", async () => {
    app = makeApp({ webhookFailures: { name: "webhook_fail", limit: 3, windowMs: 60_000 } });
    const forged = () =>
      post(
        "/webhooks/test_hook",
        signedTestHook('{"id":"f"}', { secret: "forged-secret-0123456" }),
      );
    // The counter allows its limit and refuses the next one: four forged requests are answered 401, the fifth is stopped.
    for (let i = 0; i < 4; i += 1) expect((await forged()).status).toBe(401);
    const blocked = await forged();
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBeDefined();
    expect(inbox.events).toHaveLength(0);
  });

  it("real events never use up the failure budget", async () => {
    app = makeApp({ webhookFailures: { name: "webhook_fail", limit: 2, windowMs: 60_000 } });
    for (let i = 0; i < 6; i += 1) {
      expect(
        (
          await post(
            "/webhooks/test_hook",
            signedTestHook(JSON.stringify({ id: `ok-${i}`, type: "m", account: "EXT-A" })),
          )
        ).status,
      ).toBe(200);
    }
  });

  it("unknown provider names also count as refusals (scanning is stopped), the overload backstop answers 429", async () => {
    app = makeApp({ webhookFailures: { name: "webhook_fail", limit: 2, windowMs: 60_000 } });
    for (let i = 0; i < 3; i += 1)
      expect((await post(`/webhooks/scan_${i}`, signedTestHook("{}"))).status).toBe(404);
    expect((await post("/webhooks/scan_x", signedTestHook("{}"))).status).toBe(429);

    app = makeApp({ webhook: { name: "webhook", limit: 2, windowMs: 60_000 } });
    const ok = (i: number) =>
      post(
        "/webhooks/test_hook",
        signedTestHook(JSON.stringify({ id: `bp-${i}`, type: "m", account: "EXT-A" })),
      );
    expect((await ok(1)).status).toBe(200);
    expect((await ok(2)).status).toBe(200);
    expect((await ok(3)).status).toBe(429);
  });
});

describe("GET /webhooks/:provider (verification challenge)", () => {
  it("answers what the provider defines, as plain text", async () => {
    const res = await request(app).get(`/webhooks/test_hook?token=${TEST_SECRET}&challenge=abc123`);
    expect(res.status).toBe(200);
    expect(res.text).toBe("abc123");
    expect(res.headers["content-type"]).toMatch(/text\/plain/);
  });
  it("answers 404 for a wrong token, a provider without a challenge and an unknown provider", async () => {
    expect((await request(app).get("/webhooks/test_hook?token=nope&challenge=abc")).status).toBe(
      404,
    );
    expect((await request(app).get("/webhooks/acct_hook")).status).toBe(404);
    expect((await request(app).get("/webhooks/no_such")).status).toBe(404);
  });
});
