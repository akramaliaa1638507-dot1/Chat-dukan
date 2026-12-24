import { describe, expect, it } from "vitest";
import { TABLES } from "../../isolation/registry.js";
import { DATA_MAP, PLANNED } from "./data-map.js";
import { privacyHandlers } from "./index.js";
import { MIN_RETENTION_DAYS } from "./retention.js";

// The privacy side of "every new table must be classified" (brief 3.11): the isolation registry already forces every
// table into TABLES; these checks force the same table into DATA_MAP with an answer for export, erasure and retention.
describe("personal data map", () => {
  it("has exactly one entry for every table of the isolation registry, and no ghost", () => {
    expect(DATA_MAP.map((e) => e.table).sort()).toEqual(TABLES.map((t) => t.name).sort());
  });

  it("a table with personal columns is never marked not_personal", () => {
    for (const e of DATA_MAP) {
      if (e.personal.length > 0) expect(e.erase, e.table).not.toBe("not_personal");
      if (e.subject === "none")
        expect(
          e.personal.filter((c) => c !== "reason"),
          e.table,
        ).toEqual([]);
    }
  });

  it("every customer table is erased by a handler or kept as proof on purpose, with a note", () => {
    for (const e of DATA_MAP.filter((x) => x.subject === "customer")) {
      expect(["handler", "kept_as_proof"], e.table).toContain(e.erase);
      expect(e.note.length, e.table).toBeGreaterThan(10);
    }
  });

  it("every handler named in the map is registered, and every registered handler is named in the map", () => {
    const named = new Set(
      DATA_MAP.map((e) => e.handlerId).filter((x): x is string => x !== undefined),
    );
    expect(
      privacyHandlers
        .list()
        .map((h) => h.id)
        .sort(),
    ).toEqual([...named].sort());
    for (const e of DATA_MAP.filter((x) => x.erase === "handler"))
      expect(e.handlerId, e.table).toBeDefined();
  });

  it("every entry has a note and a valid retention rule", () => {
    for (const e of DATA_MAP) {
      expect(e.note.length, e.table).toBeGreaterThan(5);
      if (e.retention.kind === "fixed_days")
        expect(e.retention.days, e.table).toBeGreaterThanOrEqual(MIN_RETENTION_DAYS);
    }
  });
});

describe("planned tables (customers, messages, AI memory, notes, agent runs, ...)", () => {
  it("none of them exists yet: when one is created it must move from PLANNED to DATA_MAP", () => {
    const real = new Set(TABLES.map((t) => t.name));
    for (const p of PLANNED)
      expect(real.has(p.table), `${p.table} exists now: move it to DATA_MAP with its handler`).toBe(
        false,
      );
  });

  it("every one is erased by a handler and says which phase builds it", () => {
    for (const p of PLANNED) {
      expect(p.erase, p.table).toBe("handler");
      expect(p.phase.length, p.table).toBeGreaterThan(0);
      if (p.retention.kind === "fixed_days")
        expect(p.retention.days, p.table).toBeGreaterThanOrEqual(MIN_RETENTION_DAYS);
    }
  });

  it("the AI notes of phase 134 moved from PLANNED to DATA_MAP with a handler (docs/05 section 19)", () => {
    expect(PLANNED.some((p) => p.table === "public.ai_notes")).toBe(false);
    const notes = DATA_MAP.find((x) => x.table === "public.ai_notes");
    expect(notes?.erase).toBe("handler");
    expect(notes?.handlerId).toBe("ai_notes");
    expect(notes?.subject).toBe("customer");
  });

  it("the order tables of phase 99 moved from PLANNED to DATA_MAP, and the orders handler covers the customer rows", () => {
    expect(PLANNED.some((p) => p.table === "public.orders")).toBe(false);
    const orders = DATA_MAP.find((x) => x.table === "public.orders");
    expect(orders?.erase).toBe("handler");
    expect(orders?.handlerId).toBe("orders");
    expect(orders?.retention).toMatchObject({ kind: "years", years: 7 });
    for (const t of ["public.order_items", "public.order_events"])
      expect(DATA_MAP.find((x) => x.table === t)?.erase, t).toBe("shop_cascade");
  });

  it("the payment tables of phase 104 moved from PLANNED to DATA_MAP: payments are kept as proof and exported by a handler, the history goes with the shop", () => {
    expect(PLANNED.some((p) => p.table === "public.payments")).toBe(false);
    const pay = DATA_MAP.find((x) => x.table === "public.payments");
    expect(pay?.erase).toBe("kept_as_proof");
    expect(pay?.handlerId).toBe("payments");
    expect(pay?.retention).toMatchObject({ kind: "years", years: 7 });
    expect(DATA_MAP.find((x) => x.table === "public.payment_events")?.erase).toBe("shop_cascade");
  });

  it("the refund and return tables of phase 111: refunds and returns are kept as proof and exported by one handler, the rest goes with the shop", () => {
    for (const t of ["public.refunds", "public.returns"]) {
      const e = DATA_MAP.find((x) => x.table === t);
      expect(e?.erase, t).toBe("kept_as_proof");
      expect(e?.handlerId, t).toBe("refunds");
      expect(e?.retention, t).toMatchObject({ kind: "years", years: 7 });
      expect(e?.personal, t).toEqual([]);
    }
    for (const t of ["public.refund_events", "public.return_items", "public.return_events"])
      expect(DATA_MAP.find((x) => x.table === t)?.erase, t).toBe("shop_cascade");
  });

  it("the delivery tables of phase 116: deliveries are kept as proof and exported by one handler, the history goes with the shop", () => {
    const d = DATA_MAP.find((x) => x.table === "public.deliveries");
    expect(d?.erase).toBe("kept_as_proof");
    expect(d?.handlerId).toBe("deliveries");
    expect(d?.retention).toMatchObject({ kind: "years", years: 7 });
    expect(d?.personal).toEqual([]);
    expect(DATA_MAP.find((x) => x.table === "public.delivery_events")?.erase).toBe("shop_cascade");
  });

  it("the tables of phase 19 moved from PLANNED to DATA_MAP with a handler each", () => {
    const planned = new Set(PLANNED.map((p) => p.table));
    for (const t of [
      "public.customers",
      "public.customer_addresses",
      "public.channel_identities",
      "public.conversations",
      "public.messages",
      "public.message_media",
    ]) {
      expect(planned.has(t), t).toBe(false);
      const e = DATA_MAP.find((x) => x.table === t);
      expect(e?.erase, t).toBe("handler");
      expect(e?.handlerId, t).toBeDefined();
    }
  });

  it("the agent run, tool call and assistant thread tables exist, so they are in DATA_MAP and no longer PLANNED", () => {
    const planned = new Set(PLANNED.map((p) => p.table));
    for (const t of [
      "public.ai_agent_runs",
      "public.ai_tool_calls",
      "public.ai_assistant_threads",
      "public.ai_assistant_messages",
      "public.ai_memory_items",
    ]) {
      expect(planned.has(t), t).toBe(false);
      expect(
        DATA_MAP.some((e) => e.table === t),
        t,
      ).toBe(true);
    }
  });

  it("AI memory (phase 33B-3c) holds no personal column, goes with the shop and is not planned any more", () => {
    expect(PLANNED.some((p) => p.table === "public.ai_memory_items")).toBe(false);
    const m = DATA_MAP.find((e) => e.table === "public.ai_memory_items");
    expect(m?.subject).toBe("shop");
    expect(m?.personal).toEqual([]);
    expect(m?.erase).toBe("shop_cascade");
  });
});
