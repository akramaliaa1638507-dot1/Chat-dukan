import { describe, expect, it } from "vitest";
import { HttpError } from "../../../problem.js";
import { OTHER_SHOP, SHOP, USER, makeFake } from "./fake-repo.test-support.js";
import { createSetupService, mapSetupDbError } from "./service.js";

// Phase 125: the assistant set-up service with in-memory stand-ins. The triggers and rights of migration 6 are database matters.
const svc = () => {
  const f = makeFake();
  return { f, s: createSetupService({ tx: f.tx, repo: f.repo }) };
};
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof HttpError ? e.code : "other";
  }
};
const find = <T extends { key: string }>(r: { tools: T[] }, key: string): T | undefined =>
  r.tools.find((t) => t.key === key);

describe("read", () => {
  it("a shop with no assistant yet sees null and every catalog tool, none granted or usable", async () => {
    const { s } = svc();
    const r = await s.get(USER, SHOP);
    expect(r.assistant).toBeNull();
    expect(r.tools).toHaveLength(13);
    expect(r.tools.some((t) => t.enabled || t.usable)).toBe(false);
  });
  it("the answer carries the shop currency for the limit box (phase 132)", async () => {
    const { s } = svc();
    expect((await s.get(USER, SHOP)).currency).toBe("PKR");
  });
});

describe("set the assistant", () => {
  it("the first call creates it; the same call again changes and writes nothing", async () => {
    const { f, s } = svc();
    const a = await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 1 });
    expect(a.assistant).toEqual({ status: "active", autonomy_level: 1, config_version: 1 });
    expect(f.state.audits).toEqual(["ai_assistant.update"]);
    const again = await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 1 });
    expect(again.assistant?.config_version).toBe(1);
    expect(f.state.writes).toEqual(["createAgent"]);
    expect(f.state.audits).toHaveLength(1);
  });
  it("a change bumps the version and is audited; each shop has its own assistant", async () => {
    const { f, s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 1 });
    const paused = await s.setAssistant(USER, SHOP, { status: "paused", autonomy_level: 0 });
    expect(paused.assistant).toEqual({ status: "paused", autonomy_level: 0, config_version: 2 });
    expect(f.state.audits).toEqual(["ai_assistant.update", "ai_assistant.update"]);
    expect((await s.get(USER, OTHER_SHOP)).assistant).toBeNull();
  });
});

describe("grant tools", () => {
  it("needs the assistant first", async () => {
    const { s } = svc();
    expect(await code(s.setToolGrant(USER, SHOP, "shop.sales_summary", { enabled: true }))).toBe(
      "assistant_not_set_up",
    );
  });
  it("only a catalog tool; anything else is a 404 and writes nothing", async () => {
    const { f, s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 1 });
    for (const k of ["shop.secret_tool", "payment.confirm", "refund.approve", "x", ""])
      expect(await code(s.setToolGrant(USER, SHOP, k, { enabled: true })), k).toBe(
        "tool_not_found",
      );
    expect(f.state.writes).toEqual(["createAgent"]);
  });
  it("a granted read tool is usable at level 0 and a draft tool needs level 1, and a paused assistant uses nothing", async () => {
    const { s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 0 });
    await s.setToolGrant(USER, SHOP, "shop.sales_summary", { enabled: true });
    const r = await s.setToolGrant(USER, SHOP, "refund.recommend", { enabled: true });
    expect(find(r, "shop.sales_summary")).toMatchObject({
      enabled: true,
      usable: true,
      min_autonomy: 0,
    });
    expect(find(r, "refund.recommend")).toMatchObject({
      enabled: true,
      usable: false,
      min_autonomy: 1,
    });
    const up = await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 1 });
    expect(find(up, "refund.recommend")?.usable).toBe(true);
    const paused = await s.setAssistant(USER, SHOP, { status: "paused", autonomy_level: 1 });
    expect(paused.tools.some((t) => t.usable)).toBe(false);
    expect(paused.tools.filter((t) => t.enabled)).toHaveLength(2);
  });
  it("granting again or taking away something that is not granted writes nothing; taking a grant away disables it", async () => {
    const { f, s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 1 });
    await s.setToolGrant(USER, SHOP, "shop.sales_summary", { enabled: false });
    expect(f.state.writes).toEqual(["createAgent"]);
    await s.setToolGrant(USER, SHOP, "shop.sales_summary", { enabled: true });
    await s.setToolGrant(USER, SHOP, "shop.sales_summary", { enabled: true });
    expect(f.state.writes).toEqual(["createAgent", "setGrant"]);
    const off = await s.setToolGrant(USER, SHOP, "shop.sales_summary", { enabled: false });
    expect(find(off, "shop.sales_summary")).toMatchObject({ enabled: false, usable: false });
    expect(f.state.audits).toEqual([
      "ai_assistant.update",
      "ai_tool_grant.set",
      "ai_tool_grant.set",
    ]);
  });
});

describe("limits and level 2 (phase 131)", () => {
  const REFUND = "refund.request_create";
  it("level 2 can be set", async () => {
    const { s } = svc();
    const r = await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 2 });
    expect(r.assistant?.autonomy_level).toBe(2);
  });
  it("a bounded tool cannot be turned on without a limit, and nothing is written", async () => {
    const { f, s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 2 });
    expect(await code(s.setToolGrant(USER, SHOP, REFUND, { enabled: true }))).toBe(
      "limit_required",
    );
    expect(f.state.writes).toEqual(["createAgent"]);
  });
  it("a bad or foreign limit is refused; a tool without limits takes none", async () => {
    const { s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 2 });
    for (const l of [
      { max_amount_minor: 0 },
      { max_amount_minor: 1.5 },
      { max_amount_minor: 1e13 },
      { other: 5 },
      { max_amount_minor: 5, other: 5 },
    ]) {
      expect(
        await code(s.setToolGrant(USER, SHOP, REFUND, { enabled: true, limits: l as never })),
        JSON.stringify(l),
      ).toBe("limit_invalid");
    }
    expect(
      await code(
        s.setToolGrant(USER, SHOP, "shop.sales_summary", {
          enabled: true,
          limits: { max_amount_minor: 5 },
        }),
      ),
    ).toBe("limits_not_allowed");
  });
  it("granted with a limit it is usable only at level 2 and while active; the limit shows in the answer", async () => {
    const { s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 1 });
    const g = await s.setToolGrant(USER, SHOP, REFUND, {
      enabled: true,
      limits: { max_amount_minor: 50000 },
    });
    expect(find(g, REFUND)).toMatchObject({
      enabled: true,
      usable: false,
      min_autonomy: 2,
      limit_names: ["max_amount_minor"],
      limits: { max_amount_minor: 50000 },
    });
    const up = await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 2 });
    expect(find(up, REFUND)?.usable).toBe(true);
    const paused = await s.setAssistant(USER, SHOP, { status: "paused", autonomy_level: 2 });
    expect(find(paused, REFUND)?.usable).toBe(false);
  });
  it("a new limit on a granted tool is one audited change; the same limit writes nothing; later grant calls keep it", async () => {
    const { f, s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 2 });
    await s.setToolGrant(USER, SHOP, REFUND, {
      enabled: true,
      limits: { max_amount_minor: 50000 },
    });
    await s.setToolGrant(USER, SHOP, REFUND, {
      enabled: true,
      limits: { max_amount_minor: 50000 },
    });
    expect(f.state.writes).toEqual(["createAgent", "setGrant"]);
    const kept = await s.setToolGrant(USER, SHOP, REFUND, { enabled: true });
    expect(find(kept, REFUND)?.limits).toEqual({ max_amount_minor: 50000 });
    const changed = await s.setToolGrant(USER, SHOP, REFUND, {
      enabled: true,
      limits: { max_amount_minor: 20000 },
    });
    expect(find(changed, REFUND)?.limits).toEqual({ max_amount_minor: 20000 });
    expect(f.state.audits).toEqual([
      "ai_assistant.update",
      "ai_tool_grant.set",
      "ai_tool_grant.set",
    ]);
  });
  it("turning it off clears the limit, so turning it on again needs a number again", async () => {
    const { s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 2 });
    await s.setToolGrant(USER, SHOP, REFUND, {
      enabled: true,
      limits: { max_amount_minor: 50000 },
    });
    const off = await s.setToolGrant(USER, SHOP, REFUND, { enabled: false });
    expect(find(off, REFUND)).toMatchObject({ enabled: false, usable: false, limits: {} });
    expect(await code(s.setToolGrant(USER, SHOP, REFUND, { enabled: true }))).toBe(
      "limit_required",
    );
  });
});

describe("the note tool and its count limit (phase 135)", () => {
  const NOTE = "conversation.note_add";
  it("needs max_notes_per_day to be turned on; a money limit is refused; a bad count is refused", async () => {
    const { s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 2 });
    expect(await code(s.setToolGrant(USER, SHOP, NOTE, { enabled: true }))).toBe("limit_required");
    expect(
      await code(
        s.setToolGrant(USER, SHOP, NOTE, {
          enabled: true,
          limits: { max_amount_minor: 5 } as never,
        }),
      ),
    ).toBe("limit_invalid");
    for (const l of [
      { max_notes_per_day: 0 },
      { max_notes_per_day: 1.5 },
      { max_notes_per_day: 1001 },
    ]) {
      expect(
        await code(s.setToolGrant(USER, SHOP, NOTE, { enabled: true, limits: l as never })),
        JSON.stringify(l),
      ).toBe("limit_invalid");
    }
    expect(
      await code(
        s.setToolGrant(USER, SHOP, "refund.request_create", {
          enabled: true,
          limits: { max_notes_per_day: 5 } as never,
        }),
      ),
    ).toBe("limit_invalid");
  });
  it("granted with a count it is usable at level 2 and shows the count; turning it off clears it", async () => {
    const { s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 2 });
    const on = await s.setToolGrant(USER, SHOP, NOTE, {
      enabled: true,
      limits: { max_notes_per_day: 20 },
    });
    expect(find(on, NOTE)).toMatchObject({
      enabled: true,
      usable: true,
      min_autonomy: 2,
      limit_names: ["max_notes_per_day"],
      limits: { max_notes_per_day: 20 },
    });
    const off = await s.setToolGrant(USER, SHOP, NOTE, { enabled: false });
    expect(find(off, NOTE)).toMatchObject({ enabled: false, usable: false, limits: {} });
  });
});

describe("the ask-for-a-person tool and its count limit (phase 137)", () => {
  const HUMAN = "conversation.request_human";
  it("needs max_handoffs_per_day to be turned on; the other limits are refused", async () => {
    const { s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 2 });
    expect(await code(s.setToolGrant(USER, SHOP, HUMAN, { enabled: true }))).toBe("limit_required");
    for (const l of [
      { max_notes_per_day: 5 },
      { max_amount_minor: 5 },
      { max_handoffs_per_day: 0 },
      { max_handoffs_per_day: 1001 },
      { max_handoffs_per_day: 2.5 },
    ]) {
      expect(
        await code(s.setToolGrant(USER, SHOP, HUMAN, { enabled: true, limits: l as never })),
        JSON.stringify(l),
      ).toBe("limit_invalid");
    }
    expect(
      await code(
        s.setToolGrant(USER, SHOP, "conversation.note_add", {
          enabled: true,
          limits: { max_handoffs_per_day: 5 } as never,
        }),
      ),
    ).toBe("limit_invalid");
  });
  it("granted with a count it is usable at level 2, not at level 1; turning it off clears the count", async () => {
    const { s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 1 });
    const g = await s.setToolGrant(USER, SHOP, HUMAN, {
      enabled: true,
      limits: { max_handoffs_per_day: 10 },
    });
    expect(find(g, HUMAN)).toMatchObject({
      enabled: true,
      usable: false,
      min_autonomy: 2,
      limit_names: ["max_handoffs_per_day"],
      limits: { max_handoffs_per_day: 10 },
    });
    expect(
      find(await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 2 }), HUMAN)
        ?.usable,
    ).toBe(true);
    expect(find(await s.setToolGrant(USER, SHOP, HUMAN, { enabled: false }), HUMAN)).toMatchObject({
      enabled: false,
      usable: false,
      limits: {},
    });
  });
});

describe("the stock correction tool and its units limit (phase 139)", () => {
  const FIX = "inventory.count_correct";
  it("needs max_units_per_correction to be turned on; the other limits and bad numbers are refused", async () => {
    const { s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 2 });
    expect(await code(s.setToolGrant(USER, SHOP, FIX, { enabled: true }))).toBe("limit_required");
    for (const l of [
      { max_notes_per_day: 5 },
      { max_amount_minor: 5 },
      { max_units_per_correction: 0 },
      { max_units_per_correction: 1_000_001 },
      { max_units_per_correction: 2.5 },
    ]) {
      expect(
        await code(s.setToolGrant(USER, SHOP, FIX, { enabled: true, limits: l as never })),
        JSON.stringify(l),
      ).toBe("limit_invalid");
    }
    expect(
      await code(
        s.setToolGrant(USER, SHOP, "conversation.note_add", {
          enabled: true,
          limits: { max_units_per_correction: 5 } as never,
        }),
      ),
    ).toBe("limit_invalid");
  });
  it("granted with a number it is usable at level 2, not at level 1; turning it off clears the number", async () => {
    const { s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 1 });
    const g = await s.setToolGrant(USER, SHOP, FIX, {
      enabled: true,
      limits: { max_units_per_correction: 10 },
    });
    expect(find(g, FIX)).toMatchObject({
      enabled: true,
      usable: false,
      min_autonomy: 2,
      limit_names: ["max_units_per_correction"],
      limits: { max_units_per_correction: 10 },
    });
    expect(
      find(await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 2 }), FIX)?.usable,
    ).toBe(true);
    expect(find(await s.setToolGrant(USER, SHOP, FIX, { enabled: false }), FIX)).toMatchObject({
      enabled: false,
      usable: false,
      limits: {},
    });
  });
});

describe("the follow-up tool and its daily limit (phase 142)", () => {
  const TASK = "followup.create";
  it("needs max_followups_per_day to be turned on; the other limits and bad numbers are refused", async () => {
    const { s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 2 });
    expect(await code(s.setToolGrant(USER, SHOP, TASK, { enabled: true }))).toBe("limit_required");
    for (const l of [
      { max_notes_per_day: 5 },
      { max_handoffs_per_day: 5 },
      { max_amount_minor: 5 },
      { max_followups_per_day: 0 },
      { max_followups_per_day: 1001 },
      { max_followups_per_day: 2.5 },
    ]) {
      expect(
        await code(s.setToolGrant(USER, SHOP, TASK, { enabled: true, limits: l as never })),
        JSON.stringify(l),
      ).toBe("limit_invalid");
    }
    expect(
      await code(
        s.setToolGrant(USER, SHOP, "conversation.note_add", {
          enabled: true,
          limits: { max_followups_per_day: 5 } as never,
        }),
      ),
    ).toBe("limit_invalid");
  });
  it("granted with a number it is usable at level 2, not at level 1; turning it off clears the number", async () => {
    const { s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 1 });
    const g = await s.setToolGrant(USER, SHOP, TASK, {
      enabled: true,
      limits: { max_followups_per_day: 10 },
    });
    expect(find(g, TASK)).toMatchObject({
      enabled: true,
      usable: false,
      min_autonomy: 2,
      limit_names: ["max_followups_per_day"],
      limits: { max_followups_per_day: 10 },
    });
    expect(
      find(await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 2 }), TASK)?.usable,
    ).toBe(true);
    expect(find(await s.setToolGrant(USER, SHOP, TASK, { enabled: false }), TASK)).toMatchObject({
      enabled: false,
      usable: false,
      limits: {},
    });
  });
});

describe("level 3 and the price change tool (phase 145)", () => {
  const PRICE = "catalog.price_change";
  it("level 3 can be set", async () => {
    const { s } = svc();
    expect(
      (await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 3 })).assistant
        ?.autonomy_level,
    ).toBe(3);
  });
  it("the sensitive tool takes no limit: turning it on needs none, and any limit is refused", async () => {
    const { s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 3 });
    for (const l of [
      { max_amount_minor: 5 },
      { max_notes_per_day: 5 },
      { max_followups_per_day: 5 },
    ]) {
      expect(
        await code(s.setToolGrant(USER, SHOP, PRICE, { enabled: true, limits: l as never })),
        JSON.stringify(l),
      ).toBe("limits_not_allowed");
    }
    expect(find(await s.setToolGrant(USER, SHOP, PRICE, { enabled: true }), PRICE)).toMatchObject({
      enabled: true,
      usable: true,
      min_autonomy: 3,
      limit_names: [],
      limits: {},
    });
  });
  it("it is usable only at level 3 and while active", async () => {
    const { s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 2 });
    expect(find(await s.setToolGrant(USER, SHOP, PRICE, { enabled: true }), PRICE)).toMatchObject({
      enabled: true,
      usable: false,
    });
    expect(
      find(await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 3 }), PRICE)
        ?.usable,
    ).toBe(true);
    expect(
      find(await s.setAssistant(USER, SHOP, { status: "paused", autonomy_level: 3 }), PRICE)
        ?.usable,
    ).toBe(false);
  });
});

describe("only people", () => {
  it("every call is a shop transaction of the person", async () => {
    const { f, s } = svc();
    await s.get(USER, SHOP);
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 1 });
    expect(new Set(f.state.txKinds)).toEqual(new Set(["shop"]));
  });
  it("database refusals become clear answers", () => {
    const status = (c: string): number | undefined => {
      const e = mapSetupDbError({ code: c });
      return e instanceof HttpError ? e.status : undefined;
    };
    expect([status("42501"), status("CD020"), status("CD022")]).toEqual([403, 403, 409]);
    const other = new Error("boom");
    expect(mapSetupDbError(other)).toBe(other);
  });
});
