import { describe, expect, it } from "vitest";
import { createPlatformAdminService, mapAdminDbError } from "./service.js";
import type { PlatformAdminRepo } from "./repo.js";
import { HttpError } from "../../problem.js";

// Phase 96: the admin service with a fake repo. The database decides the roles; here the validation and the mapping of its refusals.
const U = "11111111-1111-4111-8111-111111111111";
const ID = "44444444-4444-4444-8444-444444444444";
const good = {
  month: "2026-12-01",
  category: "hosting",
  vendor: "Railway",
  amountMinor: 2500,
  currency: "USD",
  note: null,
};
const dbErr = (code: string) => Object.assign(new Error("db"), { code });

function make(over: Partial<PlatformAdminRepo> = {}) {
  const calls: string[] = [];
  const repo: PlatformAdminRepo = {
    role: async (u) => {
      calls.push(`role ${u}`);
      return "finance";
    },
    listReports: async (u, q) => {
      calls.push(`list ${u} ${JSON.stringify(q)}`);
      return [];
    },
    getReport: async (u, id) => {
      calls.push(`get ${u} ${id}`);
      throw new Error("not used");
    },
    listCosts: async (u, q) => {
      calls.push(`costs ${u} ${JSON.stringify(q)}`);
      return [];
    },
    enterCost: async (u, i) => {
      calls.push(`enter ${u} ${JSON.stringify(i)}`);
      return ID;
    },
    correctCost: async (u, o, i) => {
      calls.push(`correct ${u} ${o} ${i.vendor}`);
      return ID;
    },
    ...over,
  };
  return { svc: createPlatformAdminService({ repo }), calls };
}
const status = async (p: Promise<unknown>): Promise<number | string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof HttpError ? e.status : "other";
  }
};

describe("platform admin service", () => {
  it("whoami gives the role the database gives, or null", async () => {
    expect(await make().svc.whoami(U)).toEqual({ role: "finance" });
    expect(await make({ role: async () => null }).svc.whoami(U)).toEqual({ role: null });
  });
  it("enter: a valid cost goes to the repo as the verified person, and the id comes back", async () => {
    const m = make();
    expect(await m.svc.enterCost(U, good)).toEqual({ id: ID });
    expect(m.calls[0]).toContain(`enter ${U}`);
  });
  it("enter: every bad value is a 422 and reaches no repo call", async () => {
    const bad = [
      { ...good, month: "2026-12-15" },
      { ...good, category: "food" },
      { ...good, vendor: "" },
      { ...good, amountMinor: -1 },
      { ...good, amountMinor: 1.5 },
      { ...good, amountMinor: 1_000_000_000_001 },
      { ...good, currency: "usd" },
      { ...good, note: "x".repeat(501) },
      { ...good, enteredBy: U },
      { ...good, extra: 1 },
      {},
      null,
    ];
    for (const b of bad) {
      const m = make();
      expect(await status(m.svc.enterCost(U, b)), JSON.stringify(b)).toBe(422);
      expect(m.calls).toHaveLength(0);
    }
  });
  it("correct: needs a real id and a valid body", async () => {
    const m = make();
    expect(await m.svc.correctCost(U, ID, { ...good, vendor: "Fly" })).toEqual({ id: ID });
    expect(m.calls[0]).toBe(`correct ${U} ${ID} Fly`);
    expect(await status(make().svc.correctCost(U, "nope", good))).toBe(404);
    expect(await status(make().svc.correctCost(U, ID, { ...good, month: "x" }))).toBe(422);
  });
  it("reports: defaults, limits and a kind are checked; an odd id is a 404", async () => {
    const m = make();
    await m.svc.listReports(U, {});
    expect(m.calls[0]).toContain('{"kind":null,"limit":30,"before":null}');
    for (const q of [
      { limit: 0 },
      { limit: 101 },
      { kind: "other" },
      { before: "yesterday" },
      { shop: "x" },
    ])
      expect(await status(make().svc.listReports(U, q))).toBe(422);
    expect(await status(make().svc.getReport(U, "../x"))).toBe(404);
  });
  it("costs: the month must be a first day", async () => {
    expect(await status(make().svc.listCosts(U, { month: "2026-12-02" }))).toBe(422);
    expect(await status(make().svc.listCosts(U, { month: "2026-12-01", includeOld: true }))).toBe(
      "ok",
    );
  });
  it("database refusals become clear answers; anything else is passed on", async () => {
    for (const [code, st] of [
      ["CD070", 403],
      ["CD071", 404],
      ["CD072", 409],
      ["CD067", 422],
      ["23514", 422],
      ["22P02", 422],
    ] as const) {
      expect(
        await status(
          make({
            enterCost: async () => {
              throw dbErr(code);
            },
          }).svc.enterCost(U, good),
        ),
        code,
      ).toBe(st);
    }
    expect(
      await status(
        make({
          enterCost: async () => {
            throw dbErr("XX000");
          },
        }).svc.enterCost(U, good),
      ),
    ).toBe("other");
    const e = new Error("plain");
    expect(mapAdminDbError(e)).toBe(e);
  });
  it("a wrong role never says whether the person is staff: the 403 text is the same for every refusal", async () => {
    try {
      await make({
        listCosts: async () => {
          throw dbErr("CD070");
        },
      }).svc.listCosts(U, {});
    } catch (e) {
      expect((e as HttpError).title).toBe("Not allowed");
    }
  });
});
