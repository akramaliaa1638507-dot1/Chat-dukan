import { beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "../../problem.js";
import { FakePrivacyEnv } from "../../test-support/fake-privacy.js";
import { PrivacyHandlerRegistry } from "./handlers.js";
import type { PrivacyHandler } from "./handlers.js";
import { consentHandler } from "./consent-handler.js";
import { MAX_EXPORT_BYTES, createPrivacyService } from "./service.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_SHOP = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CUSTOMER = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

let env: FakePrivacyEnv;
beforeEach(() => {
  env = new FakePrivacyEnv();
  env.addCustomer(SHOP, CUSTOMER);
});

function make(handlers: PrivacyHandler[] = [consentHandler]) {
  const registry = new PrivacyHandlerRegistry();
  for (const h of handlers) registry.register(h);
  return createPrivacyService({
    tx: env.tx,
    repo: env.repo,
    handlers: registry,
    customers: env.directory,
    now: () => new Date("2026-11-03T10:00:00Z"),
  });
}

/** Handlers for tests: names must be in the data map, so these reuse the consent id with a different behavior. */
function fakeHandler(over: Partial<PrivacyHandler>): PrivacyHandler {
  return {
    id: "consent",
    tables: ["public.consent_records"],
    export: () => Promise.resolve([]),
    ...over,
  };
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "no error";
  } catch (err) {
    return err instanceof HttpError ? err.code : String(err);
  }
}

describe("settings", () => {
  it("answers the defaults until something is saved", async () => {
    const s = await make().getSettings(USER, SHOP);
    expect(s).toEqual({
      retention_chat_days: 365,
      retention_media_days: 90,
      ai_memory_days: 365,
      customized: false,
    });
  });

  it("saves, answers customized, and audits before and after", async () => {
    const svc = make();
    const out = await svc.updateSettings(
      USER,
      SHOP,
      { retention_chat_days: 90, retention_media_days: 30, ai_memory_days: 180 },
      "req-1",
    );
    expect(out.customized).toBe(true);
    expect((await svc.getSettings(USER, SHOP)).retention_chat_days).toBe(90);
    const a = env.audits[0]!;
    expect(a.action).toBe("privacy.settings.update");
    expect(a.actor_type).toBe("user");
    expect(a.before).toEqual({
      retention_chat_days: 365,
      retention_media_days: 90,
      ai_memory_days: 365,
    });
    expect(a.after).toEqual({
      retention_chat_days: 90,
      retention_media_days: 30,
      ai_memory_days: 180,
    });
  });

  it("rolls the change back when the audit write fails", async () => {
    env.failAudit = true;
    await expect(
      make().updateSettings(USER, SHOP, {
        retention_chat_days: 90,
        retention_media_days: 30,
        ai_memory_days: 180,
      }),
    ).rejects.toThrow("audit write failed");
    expect(env.settings.size).toBe(0);
  });

  it("uses the shop transaction of the caller", async () => {
    await make().getSettings(USER, SHOP);
    expect(env.contexts).toEqual([{ kind: "shop", userId: USER, shopId: SHOP }]);
  });
});

describe("consent", () => {
  const body = {
    customer_id: CUSTOMER,
    purpose: "marketing" as const,
    granted: true,
    channel: "whatsapp" as const,
    text_version: "privacy-2026-11",
  };

  it("records consent for a known customer and audits it without the free text", async () => {
    const entry = await make().recordConsent(USER, SHOP, body);
    expect(entry.purpose).toBe("marketing");
    expect(env.consents).toHaveLength(1);
    expect(env.audits[0]!.action).toBe("privacy.consent.record");
    expect(env.audits[0]!.after).toEqual({
      purpose: "marketing",
      granted: true,
      channel: "whatsapp",
      text_version: "privacy-2026-11",
    });
  });

  it("refuses an unknown customer, and a customer of another shop", async () => {
    env.addCustomer(OTHER_SHOP, "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee");
    expect(
      await code(
        make().recordConsent(USER, SHOP, {
          ...body,
          customer_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        }),
      ),
    ).toBe("customer_not_found");
    expect(env.consents).toHaveLength(0);
  });

  it("lists newest first with a cursor", async () => {
    const svc = make();
    for (let i = 0; i < 3; i += 1)
      await svc.recordConsent(USER, SHOP, { ...body, granted: i % 2 === 0 });
    const first = await svc.listConsents(USER, SHOP, { customerId: null, limit: 2, before: null });
    expect(first.entries.map((e) => e.id)).toEqual(["3", "2"]);
    expect(first.next_before).toBe("2");
    const second = await svc.listConsents(USER, SHOP, {
      customerId: null,
      limit: 2,
      before: first.next_before,
    });
    expect(second.entries.map((e) => e.id)).toEqual(["1"]);
    expect(second.next_before).toBeNull();
  });
});

describe("export", () => {
  it("refuses an unknown customer and leaves no request behind", async () => {
    expect(
      await code(make().exportCustomer(USER, SHOP, "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee")),
    ).toBe("customer_not_found");
    expect(env.requests).toHaveLength(0);
  });

  it("collects the parts of every handler, records sizes only, and audits", async () => {
    const svc = make();
    await svc.recordConsent(USER, SHOP, {
      customer_id: CUSTOMER,
      purpose: "terms",
      granted: true,
      text_version: "v1",
    });
    const out = await svc.exportCustomer(USER, SHOP, CUSTOMER, "req-7");
    expect(out.export.customer_id).toBe(CUSTOMER);
    expect(out.export.generated_at).toBe("2026-11-03T10:00:00.000Z");
    expect((out.export.parts["consent"] as { purpose: string }[]).map((c) => c.purpose)).toEqual([
      "terms",
    ]);
    expect(out.request.status).toBe("completed");
    expect(out.request.type).toBe("export");
    expect(Object.keys(out.request.result)).toEqual(["consent"]);
    expect(JSON.stringify(out.request.result)).not.toContain(CUSTOMER);
    const a = env.audits.find((x) => x.action === "privacy.export.complete")!;
    expect(a.entity_id).toBe(out.request.id);
    expect(JSON.stringify(a.after)).not.toContain("terms");
  });

  it("refuses a second request while one is open", async () => {
    await env.repo.insertRequest(
      { query: () => Promise.reject(new Error("unused")) },
      { shopId: SHOP, type: "export", customerId: CUSTOMER, requestedBy: USER },
    );
    expect(await code(make().exportCustomer(USER, SHOP, CUSTOMER))).toBe("request_in_progress");
  });

  it("answers 413 and records a failed request when the export is too large", async () => {
    const big = fakeHandler({ export: () => Promise.resolve("x".repeat(MAX_EXPORT_BYTES + 10)) });
    expect(await code(make([big]).exportCustomer(USER, SHOP, CUSTOMER))).toBe("export_too_large");
    expect(env.requests).toHaveLength(1);
    expect(env.requests[0]!.status).toBe("failed");
    expect(env.requests[0]!.failure_code).toBe("export_too_large");
    expect(env.audits.map((a) => a.action)).toEqual(["privacy.request.failed"]);
  });

  it("a failing handler gives a generic 500, records the code only, and leaks nothing", async () => {
    const boom = fakeHandler({
      export: () =>
        Promise.reject(
          Object.assign(new Error("secret detail about +923001234567"), { code: "XX001" }),
        ),
    });
    const err = await make([boom])
      .exportCustomer(USER, SHOP, CUSTOMER)
      .catch((e: unknown) => e as HttpError);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).code).toBe("request_failed");
    expect((err as HttpError).message).not.toContain("secret");
    expect(env.requests[0]!.status).toBe("failed");
    expect(env.requests[0]!.failure_code).toBe("handler_failed:consent:XX001");
    expect(JSON.stringify(env.audits)).not.toContain("923001234567");
  });
});

describe("delete customer", () => {
  it("refuses an unknown customer", async () => {
    expect(
      await code(make().deleteCustomer(USER, SHOP, "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee")),
    ).toBe("customer_not_found");
    expect(env.requests).toHaveLength(0);
  });

  it("runs every erase step, stores counts only, and audits", async () => {
    const msgs = fakeHandler({ erase: () => Promise.resolve({ messages: 12, media: 3 }) });
    const out = await make([msgs]).deleteCustomer(USER, SHOP, CUSTOMER, "req-9");
    expect(out.request.status).toBe("completed");
    expect(out.request.result).toEqual({ consent: { messages: 12, media: 3 } });
    expect(env.audits[0]!.action).toBe("privacy.delete_customer.complete");
  });

  it("skips export-only holders (the consent history is kept as proof)", async () => {
    const out = await make().deleteCustomer(USER, SHOP, CUSTOMER);
    expect(out.request.result).toEqual({});
    expect(out.request.status).toBe("completed");
  });

  it("is all or nothing: a later failure undoes the earlier erase and records a failed request", async () => {
    const reg = new PrivacyHandlerRegistry();
    // two holders, using the two names the data map allows in tests: consent and a second, registered through the fake map below
    const first = fakeHandler({
      erase: () => {
        env.state["erased"] = true;
        return Promise.resolve({ rows: 1 });
      },
    });
    const second = fakeHandler({
      id: "consent2",
      tables: ["public.consent_records"],
      erase: () => Promise.reject(new Error("db down")),
    });
    // the real registry would refuse "consent2"; build the service with a stub registry that lists both
    reg.register(first);
    const svc = createPrivacyService({
      tx: env.tx,
      repo: env.repo,
      handlers: { list: () => [first, second] } as unknown as PrivacyHandlerRegistry,
      customers: env.directory,
    });
    expect(await code(svc.deleteCustomer(USER, SHOP, CUSTOMER))).toBe("request_failed");
    expect(env.state["erased"]).toBeUndefined();
    expect(env.requests).toHaveLength(1);
    expect(env.requests[0]!.status).toBe("failed");
    expect(env.requests[0]!.failure_code).toBe("handler_failed:consent2:error");
  });

  it("refuses a bad count from a handler", async () => {
    const bad = fakeHandler({ erase: () => Promise.resolve({ messages: -1 }) });
    expect(await code(make([bad]).deleteCustomer(USER, SHOP, CUSTOMER))).toBe("request_failed");
    expect(env.requests[0]!.status).toBe("failed");
  });

  it("does not hide an audit failure: nothing is erased and no request is left completed", async () => {
    const msgs = fakeHandler({
      erase: () => {
        env.state["erased"] = true;
        return Promise.resolve({ rows: 1 });
      },
    });
    env.failAudit = true;
    await expect(make([msgs]).deleteCustomer(USER, SHOP, CUSTOMER)).rejects.toThrow(
      "audit write failed",
    );
    expect(env.state["erased"]).toBeUndefined();
    expect(env.requests).toHaveLength(0);
  });
});

describe("request history", () => {
  it("lists and fetches requests of this shop only", async () => {
    const svc = make();
    await svc.exportCustomer(USER, SHOP, CUSTOMER);
    env.addCustomer(OTHER_SHOP, CUSTOMER);
    await svc.exportCustomer(USER, OTHER_SHOP, CUSTOMER);
    const page = await svc.listRequests(USER, SHOP, { limit: 10, before: null });
    expect(page.requests).toHaveLength(1);
    const id = page.requests[0]!.id;
    expect(await svc.getRequest(USER, SHOP, id)).not.toBeNull();
    expect(await svc.getRequest(USER, OTHER_SHOP, id)).toBeNull();
  });
});
