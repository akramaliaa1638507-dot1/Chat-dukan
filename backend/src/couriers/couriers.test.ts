import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SHIPMENT_STATUSES, canMoveShipment, isFinalShipmentStatus } from "./adapter.js";
import type { CourierAdapter, CourierCapability } from "./adapter.js";
import { CourierRegistry, checkAdapterContract, courierRegistry } from "./registry.js";

const migration = readFileSync(
  new URL("../../../supabase/migrations/20261106120000_catalog.sql", import.meta.url),
  "utf8",
);

/** A provider that exists only in this test: it proves a new courier plugs in without touching anything else. */
function fakeProvider(key: string, caps: CourierCapability[]): CourierAdapter {
  return {
    key,
    capabilities: new Set(caps),
    quote: () => Promise.resolve({ fee_minor: 15000, currency: "PKR", eta_minutes: 40 }),
    createShipment: (req) =>
      Promise.resolve({ external_id: `ext-${req.shipment_id}`, status: "requested" }),
    cancelShipment: () => Promise.resolve({ status: "cancelled" }),
    track: () => Promise.resolve({ status: "in_transit" }),
    verifyWebhook: () => true,
    parseWebhook: () => [
      {
        event_id: "e1",
        external_id: "x",
        status: "delivered",
        occurred_at: "2026-11-06T10:00:00Z",
      },
    ],
  };
}

describe("courier registry (code side)", () => {
  it("accepts an adapter that keeps its promises", () => {
    const r = new CourierRegistry().register(
      fakeProvider("fake_ride", ["quote", "create_shipment", "cancel", "track", "webhook"]),
    );
    expect(r.keys()).toEqual(["fake_ride"]);
    expect(r.get("fake_ride")?.capabilities.has("quote")).toBe(true);
  });
  it("rejects a declared capability without its operation, and an operation that is not declared", () => {
    const missing: CourierAdapter = {
      key: "half",
      capabilities: new Set<CourierCapability>(["cancel"]),
    };
    expect(checkAdapterContract(missing)[0]).toContain("cancel");
    expect(() => new CourierRegistry().register(missing)).toThrow(/invalid/);
    const undeclared = { ...fakeProvider("extra", ["quote"]) };
    expect(checkAdapterContract(undeclared).some((p) => p.includes("createShipment"))).toBe(true);
  });
  it("rejects a bad key and a duplicate key", () => {
    expect(() => new CourierRegistry().register(fakeProvider("Bad Key", []))).toThrow();
    const r = new CourierRegistry().register({ key: "plain_one", capabilities: new Set() });
    expect(() => r.register({ key: "plain_one", capabilities: new Set() })).toThrow(/already/);
  });
  it("no real provider is registered yet", () => {
    expect(courierRegistry.keys()).toEqual([]);
  });
});

describe("shipment status machine", () => {
  it("only moves forward and never leaves a final state", () => {
    expect(canMoveShipment("requested", "assigned")).toBe(true);
    expect(canMoveShipment("in_transit", "picked_up")).toBe(false);
    expect(canMoveShipment("delivered", "in_transit")).toBe(false);
    expect(canMoveShipment("in_transit", "in_transit")).toBe(false);
    expect(canMoveShipment("failed", "returned")).toBe(true);
    for (const s of SHIPMENT_STATUSES.filter(isFinalShipmentStatus)) {
      for (const t of SHIPMENT_STATUSES) expect(canMoveShipment(s, t), `${s} -> ${t}`).toBe(false);
    }
    expect(SHIPMENT_STATUSES.filter(isFinalShipmentStatus).sort()).toEqual([
      "cancelled",
      "delivered",
      "returned",
    ]);
  });
});

describe("courier table (database side)", () => {
  it("the seed rows are planned and have no adapter, so nothing can be switched on by accident", () => {
    const rows = [...migration.matchAll(/insert into public\.couriers[^;]*;/g)]
      .map((m) => m[0])
      .join("\n");
    expect(rows).toContain("'own_riders'");
    expect(rows).toContain("'manual_courier'");
    expect(rows).not.toMatch(/'available'/);
  });
  it("the database refuses an available courier without an adapter", () => {
    expect(migration).toContain(
      "couriers_available_needs_adapter check (status <> 'available' or adapter_key is not null)",
    );
  });
  it("no provider name is hard coded: providers are rows added later, after their terms are verified (brief 1)", () => {
    for (const name of ["bykea", "indrive", "tcs", "leopards", "dhl", "fedex"])
      expect(migration.toLowerCase()).not.toContain(name);
  });
});
