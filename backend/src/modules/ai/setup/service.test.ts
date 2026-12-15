import { describe, expect, it } from "vitest";
import { HttpError } from "../../../problem.js";
import { OTHER_SHOP, SHOP, USER, makeFake } from "./fake-repo.test-support.js";
import { createSetupService, mapSetupDbError } from "./service.js";

// Phase 125: the assistant set-up service with in-memory stand-ins. The triggers and rights of migration 6 are database matters.
const svc = () => { const f = makeFake(); return { f, s: createSetupService({ tx: f.tx, repo: f.repo }) }; };
const code = async (p: Promise<unknown>): Promise<string> => { try { await p; return "ok"; } catch (e) { return e instanceof HttpError ? e.code : "other"; } };
const find = <T extends { key: string }>(r: { tools: T[] }, key: string): T | undefined => r.tools.find((t) => t.key === key);

describe("read", () => {
  it("a shop with no assistant yet sees null and every catalog tool, none granted or usable", async () => {
    const { s } = svc();
    const r = await s.get(USER, SHOP);
    expect(r.assistant).toBeNull();
    expect(r.tools).toHaveLength(7);
    expect(r.tools.some((t) => t.enabled || t.usable)).toBe(false);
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
    expect(await code(s.setToolGrant(USER, SHOP, "shop.sales_summary", true))).toBe("assistant_not_set_up");
  });
  it("only a catalog tool; anything else is a 404 and writes nothing", async () => {
    const { f, s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 1 });
    for (const k of ["shop.secret_tool", "payment.confirm", "refund.approve", "x", ""]) expect(await code(s.setToolGrant(USER, SHOP, k, true)), k).toBe("tool_not_found");
    expect(f.state.writes).toEqual(["createAgent"]);
  });
  it("a granted read tool is usable at level 0 and a draft tool needs level 1, and a paused assistant uses nothing", async () => {
    const { s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 0 });
    await s.setToolGrant(USER, SHOP, "shop.sales_summary", true);
    const r = await s.setToolGrant(USER, SHOP, "refund.recommend", true);
    expect(find(r, "shop.sales_summary")).toMatchObject({ enabled: true, usable: true, min_autonomy: 0 });
    expect(find(r, "refund.recommend")).toMatchObject({ enabled: true, usable: false, min_autonomy: 1 });
    const up = await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 1 });
    expect(find(up, "refund.recommend")?.usable).toBe(true);
    const paused = await s.setAssistant(USER, SHOP, { status: "paused", autonomy_level: 1 });
    expect(paused.tools.some((t) => t.usable)).toBe(false);
    expect(paused.tools.filter((t) => t.enabled)).toHaveLength(2);
  });
  it("granting again or taking away something that is not granted writes nothing; taking a grant away disables it", async () => {
    const { f, s } = svc();
    await s.setAssistant(USER, SHOP, { status: "active", autonomy_level: 1 });
    await s.setToolGrant(USER, SHOP, "shop.sales_summary", false);
    expect(f.state.writes).toEqual(["createAgent"]);
    await s.setToolGrant(USER, SHOP, "shop.sales_summary", true);
    await s.setToolGrant(USER, SHOP, "shop.sales_summary", true);
    expect(f.state.writes).toEqual(["createAgent", "setGrant"]);
    const off = await s.setToolGrant(USER, SHOP, "shop.sales_summary", false);
    expect(find(off, "shop.sales_summary")).toMatchObject({ enabled: false, usable: false });
    expect(f.state.audits).toEqual(["ai_assistant.update", "ai_tool_grant.set", "ai_tool_grant.set"]);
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
    const status = (c: string): number | undefined => { const e = mapSetupDbError({ code: c }); return e instanceof HttpError ? e.status : undefined; };
    expect([status("42501"), status("CD020"), status("CD022")]).toEqual([403, 403, 409]);
    const other = new Error("boom");
    expect(mapSetupDbError(other)).toBe(other);
  });
});
