import { describe, expect, it } from "vitest";
import { setExternalStock } from "./external.js";
import type { InventoryRepo } from "./repo.js";

function fake(onHand: number, reserved: number) {
  const set: number[] = [];
  const level = { variant_id: "v", on_hand: onHand, reserved, available: onHand - reserved, version: 3, updated_at: "" };
  const repo = {
    ensureLevel: async () => undefined,
    lockLevel: async () => level,
    setOnHand: async (_q: unknown, _s: string, _v: string, value: number) => (set.push(value), { ...level, on_hand: value }),
    insertMovement: async () => undefined,
  } as unknown as InventoryRepo;
  return { repo, set };
}
const q = {} as never;

describe("stock from an outside system", () => {
  it("never goes below what orders hold", async () => {
    const f = fake(10, 4);
    expect(await setExternalStock(f.repo, q, "s", "v", -2)).toBe(true);
    expect(f.set).toEqual([4]);
  });
  it("writes nothing when the number is the same", async () => {
    const f = fake(5, 0);
    expect(await setExternalStock(f.repo, q, "s", "v", 5)).toBe(false);
    expect(f.set).toEqual([]);
  });
});
