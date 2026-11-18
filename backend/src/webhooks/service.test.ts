import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "../problem.js";
import { FakePrivacyEnv } from "../test-support/fake-privacy.js";
import {
  FakeWebhookInbox,
  FakeWebhookSecrets,
  TEST_SECRET,
  TEST_SECRET_OLD,
  signedAccountHook,
  signedTestHook,
  testAccountProvider,
  testAppProvider,
} from "../test-support/fake-webhooks.js";
import { WebhookRegistry } from "./registry.js";
import { createWebhookIngestService } from "./service.js";
import type { IngestOutcome } from "./service.js";

const SHOP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SHOP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ACC_A = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const ACC_B = "b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1";

let env: FakePrivacyEnv;
let inbox: FakeWebhookInbox;
let secrets: FakeWebhookSecrets;
let logger: { warn: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };
let svc: ReturnType<typeof createWebhookIngestService>;

beforeEach(() => {
  env = new FakePrivacyEnv();
  inbox = new FakeWebhookInbox(env);
  secrets = new FakeWebhookSecrets();
  logger = { warn: vi.fn(), error: vi.fn() };
  inbox.addAccount({
    id: ACC_A,
    shop_id: SHOP_A,
    provider_key: "test_hook",
    external_account_id: "EXT-A",
  });
  inbox.addAccount({
    id: ACC_B,
    shop_id: SHOP_B,
    provider_key: "test_hook",
    external_account_id: "EXT-B",
  });
  svc = createWebhookIngestService({
    tx: env.tx,
    repo: inbox,
    registry: new WebhookRegistry().register(testAppProvider).register(testAccountProvider),
    secrets,
    logger,
    now: () => inbox.clock.now,
  });
});

const send = (providerKey: string, req: { headers: Record<string, string>; body: string }) =>
  svc.ingest({ providerKey, raw: Buffer.from(req.body, "utf8"), headers: req.headers });
const hook = (body: object | string, o: Parameters<typeof signedTestHook>[1] = {}) =>
  signedTestHook(typeof body === "string" ? body : JSON.stringify(body), {
    now: inbox.clock.now,
    ...o,
  });
const rejection = async (p: Promise<unknown>): Promise<HttpError> => {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(HttpError);
    return e as HttpError;
  }
  throw new Error("expected a rejection");
};
const same = (errors: HttpError[]) =>
  expect(new Set(errors.map((e) => `${e.status}|${e.code}|${e.title}|${e.message}`)).size).toBe(1);

describe("accepting a verified event", () => {
  it("stores it for the shop found from the provider's account id, and keeps a hash, not the raw body", async () => {
    const body = {
      id: "evt-1",
      type: "message",
      account: "EXT-A",
      at: 1_700_000_000_000,
      text: "hello",
    };
    const out = await send("test_hook", hook(body));
    expect(out).toMatchObject({ kind: "accepted", resolved: true });
    const e = inbox.eventByDedupe("evt-1")!;
    expect(e).toMatchObject({
      shop_id: SHOP_A,
      integration_account_id: ACC_A,
      event_type: "message",
      status: "accepted",
      provider_key: "test_hook",
    });
    expect(e.body_sha256).toBe(createHash("sha256").update(JSON.stringify(body)).digest("hex"));
    expect(e.payload).toEqual(body);
    expect(e.occurred_at).toBe("2023-11-14T22:13:20.000Z");
  });

  it("two shops' events land on their own shop", async () => {
    await send("test_hook", hook({ id: "e-a", type: "m", account: "EXT-A" }));
    await send("test_hook", hook({ id: "e-b", type: "m", account: "EXT-B" }));
    expect(inbox.eventByDedupe("e-a")?.shop_id).toBe(SHOP_A);
    expect(inbox.eventByDedupe("e-b")?.shop_id).toBe(SHOP_B);
  });

  it("works inside one job transaction without a shop or a person, and writes nothing else", async () => {
    env.contexts.length = 0;
    await send("test_hook", hook({ id: "e1", type: "m", account: "EXT-A" }));
    expect(env.contexts).toEqual([{ kind: "job", userId: null, shopId: null }]);
    expect(env.audits).toHaveLength(0);
  });

  it("stores an event with an unknown account as unresolved (and answers as if all is well, so the provider stops retrying)", async () => {
    const out = await send("test_hook", hook({ id: "e1", type: "m", account: "EXT-UNKNOWN" }));
    expect(out.kind).toBe("unresolved");
    expect(inbox.eventByDedupe("e1")).toMatchObject({
      shop_id: null,
      integration_account_id: null,
      external_account_id: "EXT-UNKNOWN",
    });
  });

  it("stores an event with no account id as unresolved", async () => {
    expect((await send("test_hook", hook({ id: "e1", type: "m" }))).kind).toBe("unresolved");
    expect(inbox.eventByDedupe("e1")?.shop_id).toBeNull();
  });

  it("never delivers to a shop when two shops connected the same provider account id", async () => {
    inbox.addAccount({
      id: "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1",
      shop_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      provider_key: "test_hook",
      external_account_id: "EXT-A",
    });
    const out = await send("test_hook", hook({ id: "e1", type: "m", account: "EXT-A" }));
    expect(out.kind).toBe("unresolved");
    expect(inbox.eventByDedupe("e1")?.shop_id).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "test_hook" }),
      expect.stringContaining("more than one shop"),
    );
  });

  it("does not resolve to an account that is not connected", async () => {
    inbox.store.accounts.find((a) => a.id === ACC_A)!.status = "revoked";
    expect((await send("test_hook", hook({ id: "e1", type: "m", account: "EXT-A" }))).kind).toBe(
      "unresolved",
    );
  });
});

describe("idempotency", () => {
  it("the same event delivered again adds no row and says duplicate", async () => {
    const first = (await send(
      "test_hook",
      hook({ id: "e1", type: "m", account: "EXT-A" }),
    )) as IngestOutcome;
    const second = await send("test_hook", hook({ id: "e1", type: "m", account: "EXT-A" }));
    expect(second).toEqual({ kind: "duplicate", id: first.id });
    expect(inbox.events).toHaveLength(1);
  });

  it("many deliveries of the same event at once still make one row", async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        send("test_hook", hook({ id: "same", type: "m", account: "EXT-A" })),
      ),
    );
    expect(results.filter((r) => r.kind === "accepted")).toHaveLength(1);
    expect(results.filter((r) => r.kind === "duplicate")).toHaveLength(9);
    expect(inbox.events).toHaveLength(1);
  });

  it("an event without an id is deduplicated by a hash of its exact bytes", async () => {
    const body = JSON.stringify({ type: "m", account: "EXT-A", n: 1 });
    const a = await send("test_hook", hook(body));
    const b = await send("test_hook", hook(body));
    const other = await send(
      "test_hook",
      hook(JSON.stringify({ type: "m", account: "EXT-A", n: 2 })),
    );
    expect([a.kind, b.kind, other.kind]).toEqual(["accepted", "duplicate", "accepted"]);
    expect(inbox.events).toHaveLength(2);
    expect(inbox.events[0]?.dedupe_key).toMatch(/^body:[0-9a-f]{64}$/);
  });

  it("the same id from two different providers is two events (the key is per provider)", async () => {
    inbox.addAccount({
      id: "d1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1",
      shop_id: SHOP_A,
      provider_key: "acct_hook",
      external_account_id: "ACCT-1",
    });
    secrets.account.set("d1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1", ["account-secret-0123456"]);
    await send("test_hook", hook({ id: "shared-id", type: "m", account: "EXT-A" }));
    await send(
      "acct_hook",
      signedAccountHook(
        JSON.stringify({ id: "shared-id", type: "m", account: "ACCT-1" }),
        "ACCT-1",
        "account-secret-0123456",
      ),
    );
    expect(inbox.events).toHaveLength(2);
  });
});

describe("refusals: one answer, nothing stored", () => {
  const body = { id: "e1", type: "m", account: "EXT-A" };
  const good = () => hook(body);

  it("gives the SAME 401 for a wrong signature, a missing signature, a stale timestamp, a wrong secret and no secret", async () => {
    const wrongSecret = hook(body, { secret: "some-other-secret-0123" });
    const stale = hook(body, { at: Math.floor(inbox.clock.now / 1000) - 3600 });
    const tampered = { headers: good().headers, body: JSON.stringify({ ...body, type: "other" }) };
    const noSig = {
      headers: { "x-test-timestamp": good().headers["x-test-timestamp"] as string },
      body: good().body,
    };
    const noTs = {
      headers: { "x-test-signature": good().headers["x-test-signature"] as string },
      body: good().body,
    };
    const errors = await Promise.all(
      [wrongSecret, stale, tampered, noSig, noTs].map((r) => rejection(send("test_hook", r))),
    );
    secrets.app.set("test_hook", []); // no secret configured at all: fail closed, same answer
    errors.push(await rejection(send("test_hook", good())));
    secrets.app.set("test_hook", [TEST_SECRET]);
    for (const e of errors) expect([e.status, e.code]).toEqual([401, "invalid_signature"]);
    same(errors);
    expect(inbox.events).toHaveLength(0);
  });

  it("logs the reason for the operator, never the body or the secret", async () => {
    await rejection(send("test_hook", hook(body, { secret: "some-other-secret-0123" })));
    expect(logger.warn).toHaveBeenCalledWith(
      { provider: "test_hook", reason: "bad_signature" },
      "webhook refused",
    );
    expect(JSON.stringify([logger.warn.mock.calls, logger.error.mock.calls])).not.toContain(
      TEST_SECRET,
    );
  });

  it("an unknown provider is a 404, the same as any other path that does not exist", async () => {
    const e = await rejection(send("no_such_provider", good()));
    expect([e.status, e.code]).toEqual([404, "not_found"]);
  });

  it("checks the signature BEFORE it parses and before it touches the database", async () => {
    const parse = vi.spyOn(testAppProvider, "parse");
    const accept = vi.spyOn(inbox, "accept");
    const resolve = vi.spyOn(inbox, "resolveAccount");
    await rejection(send("test_hook", hook("not even json", { secret: "some-other-secret-0123" })));
    expect(parse).not.toHaveBeenCalled();
    expect(accept).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
    parse.mockRestore();
  });

  it("refuses a body over the provider's size limit with 413, before any check", async () => {
    const big = hook({ id: "e1", type: "m", account: "EXT-A", pad: "x".repeat(5000) });
    const e = await rejection(send("test_hook", big));
    expect([e.status, e.code]).toEqual([413, "payload_too_large"]);
    expect(inbox.events).toHaveLength(0);
  });

  it("a replayed old request is refused even though it was once valid, but an identical fresh delivery is a duplicate", async () => {
    const original = hook(body);
    await send("test_hook", original);
    inbox.clock.now += 10 * 60_000; // ten minutes later someone replays the captured request
    const e = await rejection(send("test_hook", original));
    expect(e.status).toBe(401);
    expect(inbox.events).toHaveLength(1);
    expect((await send("test_hook", hook(body))).kind).toBe("duplicate"); // the provider's real retry, freshly signed
  });

  it("accepts a signature made with the previous secret while a rotation is in progress", async () => {
    secrets.app.set("test_hook", [TEST_SECRET, TEST_SECRET_OLD]);
    expect((await send("test_hook", hook(body, { secret: TEST_SECRET_OLD }))).kind).toBe(
      "accepted",
    );
  });
});

describe("a verified event that cannot be read", () => {
  it("is refused with 400 and stores nothing (and the operator is told)", async () => {
    for (const bad of ["not json", "[1,2]", JSON.stringify({ id: "e1" })]) {
      const e = await rejection(send("test_hook", hook(bad)));
      expect([e.status, e.code], bad).toEqual([400, "invalid_payload"]);
    }
    expect(inbox.events).toHaveLength(0);
    expect(logger.error).toHaveBeenCalled();
  });

  it("a parser that returns a bad event type or dedupe key is treated as unreadable, not stored", async () => {
    const spy = vi.spyOn(testAppProvider, "parse");
    spy.mockReturnValueOnce({
      eventType: "",
      dedupeKey: null,
      externalAccountId: null,
      occurredAt: null,
      payload: {},
    });
    expect((await rejection(send("test_hook", hook({ id: "e1", type: "m" })))).status).toBe(400);
    spy.mockReturnValueOnce({
      eventType: "m",
      dedupeKey: "k".repeat(201),
      externalAccountId: null,
      occurredAt: null,
      payload: {},
    });
    expect((await rejection(send("test_hook", hook({ id: "e2", type: "m" })))).status).toBe(400);
    spy.mockRestore();
    expect(inbox.events).toHaveLength(0);
  });
});

describe("account scope (each shop has its own secret)", () => {
  const body = JSON.stringify({ id: "a-1", type: "m", account: "ACCT-1" });
  beforeEach(() => {
    inbox.addAccount({
      id: "d1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1",
      shop_id: SHOP_A,
      provider_key: "acct_hook",
      external_account_id: "ACCT-1",
    });
    inbox.addAccount({
      id: "d2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2",
      shop_id: SHOP_B,
      provider_key: "acct_hook",
      external_account_id: "ACCT-2",
    });
    secrets.account.set("d1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1", ["secret-of-shop-a-0123"]);
    secrets.account.set("d2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2", ["secret-of-shop-b-0123"]);
  });

  it("verifies with the secret of the claimed account and stores for that shop", async () => {
    const out = await send("acct_hook", signedAccountHook(body, "ACCT-1", "secret-of-shop-a-0123"));
    expect(out.kind).toBe("accepted");
    // The framework puts the account id in front of the provider's event id for a provider with a secret per account.
    expect(inbox.eventByDedupe("d1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1:a-1")).toMatchObject({
      shop_id: SHOP_A,
    });
    expect(inbox.eventByDedupe("a-1")).toBeUndefined();
  });

  it("two shops using the same event id do not collide, and one shop cannot take another shop's key", async () => {
    const sameId = (acct: string) => JSON.stringify({ id: "same", type: "m", account: acct });
    expect(
      (
        await send(
          "acct_hook",
          signedAccountHook(sameId("ACCT-1"), "ACCT-1", "secret-of-shop-a-0123"),
        )
      ).kind,
    ).toBe("accepted");
    expect(
      (
        await send(
          "acct_hook",
          signedAccountHook(sameId("ACCT-2"), "ACCT-2", "secret-of-shop-b-0123"),
        )
      ).kind,
    ).toBe("accepted");
    expect(inbox.events.map((e) => e.shop_id).sort()).toEqual([SHOP_A, SHOP_B]);
    // the same shop sending the same id again is still a duplicate
    expect(
      (
        await send(
          "acct_hook",
          signedAccountHook(sameId("ACCT-1"), "ACCT-1", "secret-of-shop-a-0123"),
        )
      ).kind,
    ).toBe("duplicate");
  });

  it("refuses an event id so long that the prefixed key would not fit", async () => {
    const e = await rejection(
      send(
        "acct_hook",
        signedAccountHook(
          JSON.stringify({ id: "k".repeat(170), type: "m", account: "ACCT-1" }),
          "ACCT-1",
          "secret-of-shop-a-0123",
        ),
      ),
    );
    expect(e.status).toBe(400);
  });

  it("shop B's secret cannot sign an event for shop A's account", async () => {
    const e = await rejection(
      send("acct_hook", signedAccountHook(body, "ACCT-1", "secret-of-shop-b-0123")),
    );
    expect(e.status).toBe(401);
    expect(inbox.events).toHaveLength(0);
  });

  it("an unknown account, a missing account header, a shared account id and an account with no secret are all the same 401 as a bad signature", async () => {
    inbox.addAccount({
      id: "d3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3",
      shop_id: SHOP_A,
      provider_key: "acct_hook",
      external_account_id: "SHARED",
    });
    inbox.addAccount({
      id: "d4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4",
      shop_id: SHOP_B,
      provider_key: "acct_hook",
      external_account_id: "SHARED",
    });
    inbox.addAccount({
      id: "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d5",
      shop_id: SHOP_B,
      provider_key: "acct_hook",
      external_account_id: "NO-SECRET",
    });
    const sign = (acct: string) => signedAccountHook(body, acct, "secret-of-shop-a-0123");
    const errors = await Promise.all([
      rejection(send("acct_hook", sign("UNKNOWN"))),
      rejection(
        send("acct_hook", {
          ...sign("ACCT-1"),
          headers: { "x-acct-signature": sign("ACCT-1").headers["x-acct-signature"] as string },
        }),
      ),
      rejection(send("acct_hook", sign("SHARED"))),
      rejection(send("acct_hook", sign("NO-SECRET"))),
      rejection(send("acct_hook", signedAccountHook(body, "ACCT-1", "wrong-secret-0123456"))),
    ]);
    same(errors);
    expect(errors[0]?.status).toBe(401);
    expect(inbox.events).toHaveLength(0);
  });

  it("a signed body that names another account than the header that chose the secret is not trusted", async () => {
    const lying = JSON.stringify({ id: "a-2", type: "m", account: "ACCT-2" });
    const e = await rejection(
      send("acct_hook", signedAccountHook(lying, "ACCT-1", "secret-of-shop-a-0123")),
    );
    expect(e.status).toBe(401);
    expect(inbox.events).toHaveLength(0);
  });

  it("looks the account up before checking the signature, but stores nothing before the signature is valid", async () => {
    const accept = vi.spyOn(inbox, "accept");
    await rejection(send("acct_hook", signedAccountHook(body, "ACCT-1", "wrong-secret-0123456")));
    expect(accept).not.toHaveBeenCalled();
  });
});

describe("challenge", () => {
  it("answers through the provider, and 404 when the provider has none or refuses", async () => {
    expect(await svc.challenge("test_hook", { token: TEST_SECRET, challenge: "abc123" })).toEqual({
      status: 200,
      body: "abc123",
    });
    expect(await svc.challenge("test_hook", { token: "wrong", challenge: "abc123" })).toBeNull();
    expect(await svc.challenge("acct_hook", {})).toBeNull();
    expect(await svc.challenge("no_such_provider", {})).toBeNull();
  });
});
