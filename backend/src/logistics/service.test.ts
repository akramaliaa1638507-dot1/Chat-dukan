import { beforeEach, describe, expect, it } from "vitest";
import type { CourierAdapter, QuoteRequest } from "../couriers/adapter.js";
import { CourierRegistry } from "../couriers/registry.js";
import { HttpError } from "../problem.js";
import { emptyContext, FakeLogisticsRepo } from "../test-support/fake-logistics.js";
import { FakePrivacyEnv } from "../test-support/fake-privacy.js";
import type { CourierContext } from "./repo.js";
import { createLogisticsService } from "./service.js";
import type { LogisticsActor } from "./service.js";
import type { DeliveryRequest, RateCardRow } from "./types.js";

// Written under the owner's testing policy: these checks have NOT been run. They state what the service must do.
const SHOP = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", currency: "PKR" };
const USER: LogisticsActor = { type: "user", userId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" };
const NOW = new Date("2026-11-07T10:00:00.000Z");
const req: DeliveryRequest = {
  country: "PK",
  city: "karachi",
  pickupCity: "lahore",
  weightKg: 2.5,
  codAmountMinor: 0,
  orderValueMinor: 500000,
  currency: "PKR",
  serviceLevel: "standard",
};

const courier = (key: string, over: Partial<CourierContext> = {}): CourierContext => ({
  courierKey: key,
  priority: 100,
  adapterKey: null,
  capabilities: {},
  integrationAccountId: null,
  quoteTtlSeconds: 600,
  requestTimeoutMs: 30,
  defaultReliabilityBp: 8000,
  supportsBookingLookup: false,
  supportsIdempotencyKey: false,
  ...over,
});
const card = (key: string, base: number, etaMax: number): RateCardRow => ({
  source: "rate_card",
  courier_key: key,
  country_code: "PK",
  service_level: "standard",
  weight_from_kg: 1,
  weight_to_kg: null,
  currency: "PKR",
  base_fee_minor: base,
  per_kg_fee_minor: 0,
  cod_fee_minor: 0,
  cod_fee_bp: 0,
  eta_min_minutes: 60,
  eta_max_minutes: etaMax,
  valid_from: "2026-01-01T00:00:00.000Z",
  valid_to: null,
  active: true,
});
const serves = (key: string) => ({
  courier_key: key,
  city: null,
  cod_supported: true,
  max_weight_kg: null,
});

let env: FakePrivacyEnv;
let repo: FakeLogisticsRepo;
let adapters: CourierRegistry;
beforeEach(() => {
  env = new FakePrivacyEnv();
  repo = new FakeLogisticsRepo();
  adapters = new CourierRegistry();
  repo.context = {
    ...emptyContext(),
    couriers: [courier("a"), courier("b")],
    serviceability: [serves("a"), serves("b")],
    cards: [card("a", 30000, 2880), card("b", 20000, 2880)],
  };
});
const svc = () => createLogisticsService({ tx: env.tx, repo, adapters, now: () => NOW });

async function fail(p: Promise<unknown>): Promise<{ code: string; paths: string[] }> {
  try {
    await p;
    return { code: "no error", paths: [] };
  } catch (err) {
    if (err instanceof HttpError)
      return { code: err.code, paths: (err.errors ?? []).map((e) => e.path) };
    return { code: String(err), paths: [] };
  }
}

describe("compare", () => {
  it("chooses by the fixed rules, stores one quote per eligible provider and one selection record", async () => {
    const r = await svc().compare(USER, SHOP, req);
    expect(r.chosen?.courierKey).toBe("b");
    expect(r.chosen?.feeMinor).toBe(20000);
    expect(r.reason).toBe("best_score");
    expect(r.requiresConfirmation).toBe(true); // auto dispatch is off by default
    expect(repo.quotes.map((q) => q.courier_key).sort()).toEqual(["a", "b"]);
    expect(repo.selections).toHaveLength(1);
    expect(repo.selections[0]?.chosenCourierKey).toBe("b");
    expect(r.chosen?.expiresAt).toBe("2026-11-07T10:10:00.000Z");
    expect(r.candidates).toHaveLength(2);
  });

  it("refuses a request in another currency and a bad weight, without storing anything", async () => {
    expect((await fail(svc().compare(USER, SHOP, { ...req, currency: "USD" }))).paths).toEqual([
      "currency",
    ]);
    expect((await fail(svc().compare(USER, SHOP, { ...req, weightKg: 0 }))).paths).toEqual([
      "weight_kg",
    ]);
    expect(repo.quotes).toHaveLength(0);
    expect(repo.selections).toHaveLength(0);
  });

  it("a shop with no provider switched on gets a recorded 'none serviceable' answer and no quote", async () => {
    repo.context = emptyContext();
    const r = await svc().compare(USER, SHOP, req);
    expect(r.chosen).toBeNull();
    expect(r.reason).toBe("none_serviceable");
    expect(repo.quotes).toHaveLength(0);
    expect(repo.selections).toHaveLength(1);
  });

  it("a provider that does not serve the city is rejected and named", async () => {
    repo.context.serviceability = [serves("a")];
    const r = await svc().compare(USER, SHOP, req);
    expect(r.chosen?.courierKey).toBe("a");
    expect(r.candidates.find((c) => c.courierKey === "b")?.rejected).toBe("not_serviceable");
  });

  it("a fresh comparison supersedes the earlier valid quote of the same request", async () => {
    const first = await svc().compare(USER, SHOP, req);
    const second = await svc().compare(USER, SHOP, req);
    expect(first.chosen?.quoteId).not.toBe(second.chosen?.quoteId);
    expect(repo.quotes.filter((q) => q.status === "valid")).toHaveLength(2); // one valid per provider
    expect(repo.quotes.filter((q) => q.status === "superseded")).toHaveLength(2);
  });

  it("after a failed booking it skips the provider already tried and links the earlier choice", async () => {
    const first = await svc().compare(USER, SHOP, req);
    const next = await svc().compare({ type: "system" }, SHOP, req, {
      exclude: ["b"],
      afterFailure: true,
      previousSelectionId: first.selectionId,
    });
    expect(next.chosen?.courierKey).toBe("a");
    expect(next.reason).toBe("alternative_after_failure");
    expect(repo.selections[1]?.previousSelectionId).toBe(first.selectionId);
    expect(repo.selections[1]?.createdByType).toBe("system");
  });

  it("runs in the right database context for a person, the system and an AI agent", async () => {
    await svc().compare(USER, SHOP, req);
    await svc().compare({ type: "system" }, SHOP, req);
    await svc().compare({ type: "ai" }, SHOP, req);
    expect(env.contexts.filter((c) => c.userId !== null)).not.toHaveLength(0);
    expect(env.contexts.every((c) => c.shopId === SHOP.id)).toBe(true);
    expect(repo.selections.map((s) => s.createdByType)).toEqual(["user", "system", "ai"]);
  });
});

describe("provider quotes", () => {
  const fakeRide = (quote: CourierAdapter["quote"]): CourierAdapter => ({
    key: "fake_ride",
    capabilities: new Set(["quote"] as const),
    ...(quote ? { quote } : {}),
  });

  it("a provider that can quote overrides the rate card", async () => {
    adapters.register(
      fakeRide((_r: QuoteRequest) =>
        Promise.resolve({ fee_minor: 10000, currency: "PKR", eta_minutes: 90 }),
      ),
    );
    repo.context.couriers = [courier("a", { adapterKey: "fake_ride" }), courier("b")];
    const r = await svc().compare(USER, SHOP, req);
    expect(r.chosen?.courierKey).toBe("a");
    expect(r.candidates.find((c) => c.courierKey === "a")).toMatchObject({
      feeMinor: 10000,
      source: "provider_api",
    });
  });

  it("a slow provider falls back to the rate card and the comparison still answers", async () => {
    adapters.register(fakeRide(() => new Promise(() => undefined)));
    repo.context.couriers = [
      courier("a", { adapterKey: "fake_ride", requestTimeoutMs: 10 }),
      courier("b"),
    ];
    const r = await svc().compare(USER, SHOP, req);
    const a = r.candidates.find((c) => c.courierKey === "a");
    expect(a).toMatchObject({
      feeMinor: 30000,
      source: "rate_card",
      note: "provider_quote_failed",
    });
  });

  it("a provider answer in the wrong currency is ignored", async () => {
    adapters.register(fakeRide(() => Promise.resolve({ fee_minor: 1, currency: "USD" })));
    repo.context.couriers = [courier("a", { adapterKey: "fake_ride" }), courier("b")];
    const r = await svc().compare(USER, SHOP, req);
    expect(r.candidates.find((c) => c.courierKey === "a")).toMatchObject({
      feeMinor: 30000,
      note: "provider_quote_invalid",
    });
  });
});

describe("quotes are used once, before they expire", () => {
  it("returns a valid quote, then refuses it after it expired and marks it expired", async () => {
    const r = await svc().compare(USER, SHOP, req);
    const id = r.chosen?.quoteId as string;
    expect((await svc().getUsableQuote(USER, SHOP, id)).status).toBe("valid");
    const later = createLogisticsService({
      tx: env.tx,
      repo,
      adapters,
      now: () => new Date(NOW.getTime() + 11 * 60_000),
    });
    expect((await fail(later.getUsableQuote(USER, SHOP, id))).code).toBe("quote_expired");
    expect(repo.quotes.find((q) => q.id === id)?.status).toBe("expired");
  });
  it("refuses a used quote, a superseded quote and an unknown quote", async () => {
    const first = await svc().compare(USER, SHOP, req);
    const firstId = first.chosen?.quoteId as string;
    await svc().compare(USER, SHOP, req);
    expect((await fail(svc().getUsableQuote(USER, SHOP, firstId))).code).toBe("quote_superseded");
    const q = repo.quotes.find((x) => x.status === "valid");
    if (q) q.status = "used";
    expect((await fail(svc().getUsableQuote(USER, SHOP, q?.id ?? ""))).code).toBe("quote_used");
    expect(
      (await fail(svc().getUsableQuote(USER, SHOP, "00000000-0000-4000-8000-0000000000ff"))).code,
    ).toBe("quote_not_found");
  });
});

describe("delivery policy", () => {
  it("shows the safe defaults with the shop currency when nothing is saved", async () => {
    const p = await svc().getPolicy(USER.userId, SHOP);
    expect(p).toMatchObject({
      auto_dispatch: false,
      weight_price: 50,
      weight_eta: 30,
      weight_reliability: 20,
      currency: "PKR",
    });
  });
  it("weights must add up to 100", async () => {
    expect((await fail(svc().updatePolicy(USER.userId, SHOP, { weight_price: 60 }))).paths).toEqual(
      ["weight_price"],
    );
    expect(repo.policy).toBeNull();
  });
  it("saves a change and audits before and after", async () => {
    const p = await svc().updatePolicy(USER.userId, SHOP, {
      auto_dispatch: true,
      max_delivery_fee_minor: 50000,
    });
    expect(p).toMatchObject({ auto_dispatch: true, max_delivery_fee_minor: 50000 });
    const a = env.audits.at(-1);
    expect(a?.action).toBe("delivery_policy.update");
    expect(a?.before).toMatchObject({ auto_dispatch: false, max_delivery_fee_minor: null });
    expect(a?.after).toMatchObject({ auto_dispatch: true, max_delivery_fee_minor: 50000 });
  });
  it("the saved policy changes the next choice (a fee limit rejects the dearer provider)", async () => {
    await svc().updatePolicy(USER.userId, SHOP, { max_delivery_fee_minor: 25000 });
    const r = await svc().compare(USER, SHOP, req);
    expect(r.chosen?.courierKey).toBe("b");
    expect(r.candidates.find((c) => c.courierKey === "a")?.rejected).toBe("fee_over_limit");
  });
});
