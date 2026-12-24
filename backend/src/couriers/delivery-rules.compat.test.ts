import { DELIVERY_STATUSES, DELIVERY_TRANSITIONS } from "@chatdukan/shared";
import { describe, expect, it } from "vitest";
import { SHIPMENT_STATUSES, canMoveShipment } from "./adapter.js";

// Phase 115: the delivery rules of `shared/src/deliveries/states.ts` use the words and the forward-only moves of the courier status machine of phase 13. This
// test fails when one side changes without the other.
describe("delivery rules and the courier status machine", () => {
  it("use the same status words in the same order", () => {
    expect([...DELIVERY_STATUSES]).toEqual([...SHIPMENT_STATUSES]);
  });
  it("every move of the delivery table is a move the courier machine allows", () => {
    for (const t of DELIVERY_TRANSITIONS)
      if (t.from !== null) expect(canMoveShipment(t.from, t.to), `${t.from}>${t.to}`).toBe(true);
  });
  it("every move the courier machine allows is in the delivery table for some method", () => {
    for (const from of SHIPMENT_STATUSES)
      for (const to of SHIPMENT_STATUSES) {
        if (canMoveShipment(from, to))
          expect(
            DELIVERY_TRANSITIONS.some((t) => t.from === from && t.to === to),
            `${from}>${to}`,
          ).toBe(true);
      }
  });
});
