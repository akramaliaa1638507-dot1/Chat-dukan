import { describe, expect, it } from "vitest";
import {
  MAX_DIGEST_CHARS,
  MAX_ROWS_PER_SECTION,
  renderAlert,
  renderDigest,
  renderReport,
} from "./render.js";
import type { StoredReport } from "./repo.js";
import type { ReportTables, Section } from "../platform-reports/index.js";
import { tables } from "../platform-narrative/fixtures.test-support.js";

// Phase 95: the plain text of the report email and of the alert. Pure.
const SHOP = "abcdef12-3456-4789-8abc-def012345678";
const NOW = new Date("2026-12-08T05:30:00Z");
const report = (over: Partial<StoredReport> = {}, t: ReportTables = tables()): StoredReport => ({
  reportId: "44444444-4444-4444-8444-444444444444",
  kind: "ai_cost",
  period: { start: "2026-12-07", end: "2026-12-07" },
  tables: t,
  narrative: "Cost was steady.",
  narrativeChecked: true,
  createdAt: "2026-12-08 05:30:00+00",
  ...over,
});
const bigSection = (i: number, cell: string): Section => ({
  key: `s${i}`,
  title: `Section ${i}`,
  basis: "estimate",
  columns: ["a", "b"],
  truncated: false,
  rows: Array.from({ length: MAX_ROWS_PER_SECTION }, () => [cell, cell]),
});

describe("renderReport", () => {
  it("names the kind and the day, or the period", () => {
    expect(renderReport(report())).toContain("== AI cost, 2026-12-07");
    expect(renderReport(report({ period: { start: "2026-11-30", end: "2026-12-06" } }))).toContain(
      "== AI cost, 2026-11-30 to 2026-12-06",
    );
  });
  it("shows the narrative only when it was checked; otherwise says figures only", () => {
    expect(renderReport(report())).toContain("figures checked by code):\nCost was steady.");
    const t = renderReport(report({ narrativeChecked: false }));
    expect(t).toContain("Summary: none (figures only).");
    expect(t).not.toContain("Cost was steady.");
    expect(renderReport(report({ narrative: null, narrativeChecked: false }))).toContain(
      "Summary: none",
    );
  });
  it("labels what a section is, and prints the notes", () => {
    const t = renderReport(report());
    expect(t).toContain("Cost by day (estimate, not an invoice)");
    expect(t).toContain("- AI cost is an estimate from token counts.");
  });
  it("cuts a shop id to its first 8 characters and nothing else", () => {
    const t = renderReport(
      report(
        {},
        tables({
          sections: [
            {
              key: "k",
              title: "Shops",
              basis: "estimate",
              columns: ["shop_id", "cost_micro"],
              rows: [[SHOP, 5]],
              truncated: false,
            },
          ],
        }),
      ),
    );
    expect(t).toContain("abcdef12 | 5");
    expect(t).not.toContain(SHOP);
    expect(t).not.toContain("abcdef12-");
  });
  it("cuts a section to the row limit and says so; a cell cannot break the table", () => {
    const rows = Array.from({ length: MAX_ROWS_PER_SECTION + 5 }, (_x, i) => [`r${i}`, i]);
    const t = renderReport(
      report(
        {},
        tables({
          sections: [
            {
              key: "k",
              title: "Many",
              basis: "period_figures",
              columns: ["name", "n"],
              rows,
              truncated: true,
            },
          ],
        }),
      ),
    );
    expect(t).toContain(`showing ${MAX_ROWS_PER_SECTION} of ${MAX_ROWS_PER_SECTION + 5} rows`);
    expect(t).toContain("r24 | 24");
    expect(t).not.toContain("r25 | 25");
    expect(t).toContain("the report itself was cut at its row limit");
    const odd = renderReport(
      report(
        {},
        tables({
          sections: [
            {
              key: "k",
              title: "T",
              basis: "period_figures",
              columns: ["x"],
              rows: [["a|b\nc"]],
              truncated: false,
            },
          ],
        }),
      ),
    );
    expect(odd).toContain("a b c");
  });
  it("an empty section says no rows", () => {
    expect(
      renderReport(
        report(
          {},
          tables({
            sections: [
              {
                key: "k",
                title: "Empty",
                basis: "snapshot_now",
                columns: ["x"],
                rows: [],
                truncated: false,
              },
            ],
          }),
        ),
      ),
    ).toContain("no rows");
  });
  it("holds no link and no markup", () => {
    expect(renderReport(report())).not.toMatch(/https?:|<[a-z]/i);
  });
});

describe("renderDigest", () => {
  it("one email: product name and date in the subject, every report in the text, all marked as included", () => {
    const d = renderDigest(
      [report(), report({ reportId: "55555555-5555-4555-8555-555555555555", kind: "ai_usage" })],
      NOW,
    );
    expect(d.subject).toBe("ChatDukan platform reports 2026-12-08");
    expect(d.included).toEqual([
      "44444444-4444-4444-8444-444444444444",
      "55555555-5555-4555-8555-555555555555",
    ]);
    expect(d.omitted).toBe(0);
    expect(d.text).toContain("== AI cost");
    expect(d.text).toContain("== AI usage");
    expect(d.text).toContain("Shop ids are shortened to 8 characters.");
  });
  it("stays under the size limit: later reports wait for the next email and are NOT listed as included", () => {
    const big = tables({ sections: [bigSection(1, "x".repeat(900))] });
    const rs = [1, 2, 3, 4].map((i) =>
      report({ reportId: `0000000${i}-0000-4000-8000-000000000000` }, big),
    );
    const d = renderDigest(rs, NOW);
    expect(d.text.length).toBeLessThanOrEqual(MAX_DIGEST_CHARS + 200);
    expect(d.included.length).toBeGreaterThan(0);
    expect(d.included.length).toBeLessThan(4);
    expect(d.omitted).toBe(4 - d.included.length);
    expect(d.text).toContain("will follow in the next email");
    expect(d.included).toEqual(rs.slice(0, d.included.length).map((r) => r.reportId));
  });
  it("one report that is longer than the limit alone is cut, said so, and still counts as sent (it stays stored in full)", () => {
    const huge = tables({
      sections: Array.from({ length: 40 }, (_x, i) => bigSection(i, "y".repeat(400))),
    });
    const d = renderDigest([report({}, huge)], NOW);
    expect(d.text.length).toBeLessThanOrEqual(MAX_DIGEST_CHARS + 200);
    expect(d.text).toContain("(cut for length; the full report is stored)");
    expect(d.included).toHaveLength(1);
  });
  it("no reports: no included ids", () => {
    expect(renderDigest([], NOW).included).toEqual([]);
  });
});

describe("renderAlert", () => {
  it("lists codes only, one line each, and names no figure or message", () => {
    const a = renderAlert(
      [
        { kind: "ai_cost", period: "2026-12-07", code: "build_ReportInputTooLarge" },
        { kind: "job", period: null, code: "agent_not_active" },
        { kind: "ai_usage", period: "2026-11-30..2026-12-06", code: "narrative_blocked:no_prompt" },
      ],
      NOW,
    );
    expect(a.subject).toBe("ChatDukan ALERT: platform reports 2026-12-08");
    expect(a.text).toContain("- ai_cost 2026-12-07: build_ReportInputTooLarge");
    expect(a.text).toContain("- job: agent_not_active");
    expect(a.text).toContain("- ai_usage 2026-11-30..2026-12-06: narrative_blocked:no_prompt");
  });
  it("a code is cut to safe characters and 80 characters, so free text cannot ride in an alert", () => {
    const a = renderAlert(
      [{ kind: "job", period: null, code: `secret key=abc <b>${"z".repeat(200)}` }],
      NOW,
    );
    const line = a.text.split("\n").find((l) => l.startsWith("- job:")) ?? "";
    expect(line).not.toMatch(/[ <>=]\w*key=|<b>/);
    expect(line.length).toBeLessThanOrEqual("- job: ".length + 80);
  });
});
