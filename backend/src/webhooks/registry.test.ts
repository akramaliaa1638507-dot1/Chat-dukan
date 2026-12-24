import { describe, expect, it } from "vitest";
import { testAccountProvider, testAppProvider } from "../test-support/fake-webhooks.js";
import { DEFAULT_WEBHOOK_BODY_BYTES, MAX_WEBHOOK_BODY_BYTES } from "./provider.js";
import type { WebhookProvider } from "./provider.js";
import { WebhookRegistry, WebhookRegistryError, webhookProviders } from "./registry.js";
import { MIN_WEBHOOK_SECRET_LENGTH, envWebhookSecrets } from "./secrets.js";

const with_ = (over: Partial<WebhookProvider>): WebhookProvider =>
  ({ ...testAppProvider, ...over }) as WebhookProvider;
const problem = (p: WebhookProvider) => {
  try {
    new WebhookRegistry().register(p);
  } catch (e) {
    expect(e).toBeInstanceOf(WebhookRegistryError);
    return (e as Error).message;
  }
  return null;
};

describe("WebhookRegistry", () => {
  it("registers valid providers and lists them", () => {
    const r = new WebhookRegistry().register(testAppProvider).register(testAccountProvider);
    expect(r.keys()).toEqual(["acct_hook", "test_hook"]);
    expect(r.get("test_hook")).toBe(testAppProvider);
    expect(r.get("nope")).toBeUndefined();
  });

  it("the real registry is empty in phase 17: no provider is named or enabled", () => {
    expect(webhookProviders.keys()).toEqual([]);
  });

  it("refuses a bad key, a duplicate and an account provider that cannot name its account", () => {
    expect(problem(with_({ key: "Bad Key" }))).toContain("key must be");
    expect(problem(with_({ key: "x" }))).toContain("key must be");
    expect(() => new WebhookRegistry().register(testAppProvider).register(testAppProvider)).toThrow(
      /registered twice/,
    );
    const { peekAccount: _drop, ...noPeek } = testAccountProvider;
    expect(problem(noPeek as WebhookProvider)).toContain("peekAccount");
  });

  it("refuses a scheme that cannot protect anything", () => {
    const hmac = testAppProvider.scheme as Extract<WebhookProvider["scheme"], { kind: "hmac" }>;
    expect(problem(with_({ scheme: { ...hmac, algorithm: "sha1" as never } }))).toContain(
      "algorithm",
    );
    expect(problem(with_({ scheme: { ...hmac, signatureHeader: "X-Mixed" } }))).toContain(
      "signatureHeader",
    );
    expect(problem(with_({ scheme: { ...hmac, encoding: "base32" as never } }))).toContain(
      "encoding",
    );
    const { timestamp: _t, ...noStamp } = hmac;
    expect(problem(with_({ scheme: { ...noStamp, signed: "timestamp_dot_body" } }))).toContain(
      "timestamp header",
    );
    expect(problem(with_({ scheme: { ...hmac, signed: "body" } }))).toContain(
      "not part of the signed text",
    );
    expect(
      problem(
        with_({
          scheme: {
            ...hmac,
            timestamp: { header: "x-test-timestamp", unit: "seconds", toleranceSeconds: 5 },
          },
        }),
      ),
    ).toContain("tolerance");
    expect(
      problem(
        with_({
          scheme: {
            ...hmac,
            timestamp: { header: "x-test-timestamp", unit: "seconds", toleranceSeconds: 86_400 },
          },
        }),
      ),
    ).toContain("tolerance");
    expect(problem(with_({ scheme: { kind: "custom" } as never }))).toContain("verify()");
  });

  it("refuses a body limit above the hard ceiling and gives the default when none is set", () => {
    expect(problem(with_({ maxBodyBytes: MAX_WEBHOOK_BODY_BYTES + 1 }))).toContain("maxBodyBytes");
    expect(problem(with_({ maxBodyBytes: 0 }))).toContain("maxBodyBytes");
    const r = new WebhookRegistry();
    expect(r.bodyLimit(testAppProvider)).toBe(4096);
    const { maxBodyBytes: _m, ...open } = testAppProvider;
    expect(r.bodyLimit(open as WebhookProvider)).toBe(DEFAULT_WEBHOOK_BODY_BYTES);
  });
});

describe("envWebhookSecrets", () => {
  const long = "x".repeat(MIN_WEBHOOK_SECRET_LENGTH);
  it("reads WEBHOOK_SECRET_<KEY>, several values for a rotation, newest first", async () => {
    const s = envWebhookSecrets({ WEBHOOK_SECRET_TEST_HOOK: `${long}1, ${long}2` });
    expect((await s.appSecrets("test_hook")).map(String)).toEqual([`${long}1`, `${long}2`]);
  });
  it("ignores a short value (a placeholder) and a missing variable: no secret means every event is refused", async () => {
    const s = envWebhookSecrets({
      WEBHOOK_SECRET_TEST_HOOK: "short, " + long,
      WEBHOOK_SECRET_OTHER: "changeme",
    });
    expect((await s.appSecrets("test_hook")).map(String)).toEqual([long]);
    expect(await s.appSecrets("other")).toEqual([]);
    expect(await s.appSecrets("absent")).toEqual([]);
  });
  it("gives no account secret until an adapter wires the credential store (fail closed)", async () => {
    expect(
      await envWebhookSecrets({}).accountSecrets({
        shopId: "s",
        integrationAccountId: "a",
        providerKey: "acct_hook",
      }),
    ).toEqual([]);
  });
});
