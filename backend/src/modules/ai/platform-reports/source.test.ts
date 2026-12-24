import { describe, expect, it } from "vitest";
import { MAX_INPUT_ROWS, ReportInputTooLarge, createPlatformOpsSource } from "./source.js";
import type { Queryable } from "../../../db/pool.js";

function fake(rowCount: number, seen: { text: string; values?: unknown[] }[]): Queryable {
  return {
    query: async (text: string, values?: unknown[]) => {
      seen.push({ text, values });
      return { rows: Array.from({ length: rowCount }, () => ({}) as never), rowCount };
    },
  } as unknown as Queryable;
}

describe("platform ops source", () => {
  it("passes the period as values and asks for one row more than the limit", async () => {
    const seen: { text: string; values?: unknown[] }[] = [];
    const src = createPlatformOpsSource(fake(3, seen));
    await src.aiUsageDaily({ start: "2026-12-01", end: "2026-12-02" });
    expect(seen[0]?.values).toEqual(["2026-12-01", "2026-12-02"]);
    expect(seen[0]?.text).toContain(`limit ${MAX_INPUT_ROWS + 1}`);
    expect(seen[0]?.text).not.toContain("2026-12");
  });
  it("looks up hand-entered costs by the first day of the months the period touches", async () => {
    const seen: { text: string; values?: unknown[] }[] = [];
    await createPlatformOpsSource(fake(0, seen)).costEntriesCurrent({
      start: "2026-11-20",
      end: "2026-12-02",
    });
    expect(seen[0]?.values).toEqual(["2026-11-01", "2026-12-01"]);
  });
  it("refuses to build from partial data when a view returns more rows than the limit", async () => {
    const src = createPlatformOpsSource(fake(6, []), 5);
    await expect(
      src.aiUsageDaily({ start: "2026-12-01", end: "2026-12-01" }),
    ).rejects.toBeInstanceOf(ReportInputTooLarge);
    await expect(createPlatformOpsSource(fake(5, []), 5).jobQueueState()).resolves.toHaveLength(5);
  });
});
