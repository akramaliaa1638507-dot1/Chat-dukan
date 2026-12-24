import { describe, expect, it } from "vitest";
import { MAX_NARRATIVE_CHARS, checkNarrative, normalizeFigure } from "./consistency.js";
import { SHOP_UUID, tables } from "./fixtures.test-support.js";

// Phase 94: the consistency check. Every figure of the narrative must be a figure of the tables the model was shown.
const t = tables();
const ok = (s: string) => expect(checkNarrative(s, t)).toEqual({ ok: true });
const bad = (s: string, reason: string, figure?: string) =>
  expect(checkNarrative(s, t)).toEqual(
    figure === undefined ? { ok: false, reason } : { ok: false, reason, figure },
  );

describe("normalizeFigure", () => {
  it("one spelling for one figure", () => {
    expect(normalizeFigure("1,250.50")).toBe("1250.5");
    expect(normalizeFigure("007")).toBe("7");
    expect(normalizeFigure("0.50")).toBe("0.5");
    expect(normalizeFigure("12.00")).toBe("12");
    expect(normalizeFigure("0")).toBe("0");
  });
});

describe("checkNarrative: figures", () => {
  it("accepts figures repeated from the tables, with commas, a percent sign and a trailing zero", () => {
    ok(
      "Cost was 1,250,500 micro-units on 2026-12-01 over 120 runs.\n\n- 2.5% failed, a p95_duration_ms of 840.",
    );
    ok("990000 on the second day, 98 runs, failure 0%, 2.50 percent on the first.");
  });
  it("accepts the dates of the period and the report", () => {
    ok("Period 2026-12-01 to 2026-12-07, built on 2026-12-08.");
  });
  it("refuses a figure that is not in the tables: invented, derived, rounded", () => {
    bad("Cost was 1,300,000 micro-units.", "figure_not_in_tables", "1,300,000");
    bad("Total cost was 2240500 over 218 runs.", "figure_not_in_tables", "2240500");
    bad("About 1.25 million.", "figure_not_in_tables", "1.25");
  });
  it("a refusal names the first bad figure and nothing else is accepted around it", () => {
    bad("120 runs and then 121 runs.", "figure_not_in_tables", "121");
  });
  it("digits of a shop id do not make figures allowed", () => {
    bad("Shop cost 4222 micro-units.", "figure_not_in_tables", "4222");
    bad("Shop 8222 was the top shop.", "figure_not_in_tables", "8222");
  });
  it("a word with a digit is free only when it is written like that in the tables", () => {
    ok("The p95_duration_ms was 840.");
    bad("The p99_duration_ms was 840.", "figure_not_in_tables", "99");
    bad("USD1500 was spent.", "figure_not_in_tables", "1500");
  });
  it("a narrative with no figure at all is fine", () => {
    ok("Nothing unusual this week.\n\n- Costs and failures look normal.");
  });
});

describe("checkNarrative: everything else", () => {
  it("refuses an empty text and a text that is too long", () => {
    bad("   ", "empty");
    bad("a".repeat(MAX_NARRATIVE_CHARS + 1), "too_long");
    ok("a".repeat(MAX_NARRATIVE_CHARS));
  });
  it("refuses markup and links", () => {
    for (const s of [
      "See <b>cost</b>.",
      "Open https://example.com now.",
      "Visit www.example.com.",
      "A `code` word.",
      "[click](x)",
    ])
      bad(s, "markup");
  });
  it("refuses a shop id", () => {
    bad(`Shop ${SHOP_UUID} cost most.`, "shop_id");
  });
  it("judges against the tables it is given, not any others", () => {
    const cut = tables({
      sections: [
        {
          key: "cost_by_day",
          title: "Cost by day",
          basis: "estimate",
          columns: ["day", "runs"],
          truncated: true,
          rows: [["2026-12-01", 120]],
        },
      ],
    });
    expect(checkNarrative("98 runs on the second day.", cut)).toMatchObject({
      ok: false,
      figure: "98",
    });
    expect(checkNarrative("120 runs on the first day.", cut)).toEqual({ ok: true });
  });
});
