import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createOutboxHandlerRegistry } from "../../jobs/registry.js";
import {
  ORDER_EVENT_TYPES,
  ORDER_EVENT_TYPES_WITH_LISTENER,
  orderEventAckHandlers,
} from "./events.js";

// Phase 102: the order events are acknowledged, so none retries and dies for want of a handler.
describe("order event acknowledge handlers", () => {
  it("there is one for each event the acceptance service writes that has no real listener, and the registry accepts them", () => {
    const reg = createOutboxHandlerRegistry([...orderEventAckHandlers]);
    expect(
      reg
        .list()
        .map((h) => h.eventType)
        .sort(),
    ).toEqual(["order.accepted", "order.awaiting_approval"]);
    for (const t of ["order.accepted", "order.awaiting_approval"])
      expect(reg.get(t)?.ai).toBe(false);
  });
  it("the type with a real listener (phase 109) is not acknowledged here, so no type is registered twice and none is missing", () => {
    expect(ORDER_EVENT_TYPES_WITH_LISTENER).toEqual(["order.cancelled"]);
    const all = [
      ...orderEventAckHandlers.map((h) => h.eventType),
      ...ORDER_EVENT_TYPES_WITH_LISTENER,
    ];
    expect(all.sort()).toEqual([...ORDER_EVENT_TYPES].sort());
  });
  it("the acceptance service emits exactly these types: the status names after `order.`", () => {
    const src = readFileSync(new URL("./acceptance.ts", import.meta.url), "utf8");
    expect(src).toContain("eventType: `order.${to}`");
    // to is one of accepted, awaiting_approval or cancelled in every call of finish
    const calls = [...src.matchAll(/return finish\(q, shopId, order, ("[a-z_]+"|to)/g)].map(
      (m) => m[1],
    );
    expect(calls.sort()).toEqual(['"accepted"', '"cancelled"', "to"].sort());
    expect(ORDER_EVENT_TYPES).toEqual([
      "order.accepted",
      "order.awaiting_approval",
      "order.cancelled",
    ]);
  });
  it("a handler does nothing and completes", async () => {
    for (const e of orderEventAckHandlers)
      await expect(e.handler({} as never)).resolves.toBeUndefined();
  });
  it("the worker registers them", () => {
    const w = readFileSync(new URL("../../worker.ts", import.meta.url), "utf8");
    expect(w).toContain("...orderEventAckHandlers,");
  });
});
