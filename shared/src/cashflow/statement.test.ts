import { describe, expect, it } from "vitest";
import { parseStatementCsv, statementKeys, suggestMatches } from "./statement.js";

describe("statement", () => {
  it("reads rows, keeps signs and reports bad ones", () => {
    const got = parseStatementCsv('date,amount,reference\n2026-12-01,"1,500.00",A1\n02/12/2026,-200,B2\n31/02/2026,5,x', "PKR");
    expect(got.lines).toEqual([
      { date: "2026-12-01", amountMinor: 150000, reference: "A1" },
      { date: "2026-12-02", amountMinor: -20000, reference: "B2" },
    ]);
    expect(got.badRows).toEqual([4]);
  });
  it("uses every book entry once and only within the days", () => {
    const line = { date: "2026-12-05", amountMinor: 100, reference: "" };
    const books = [{ journalId: "a", date: "2026-12-04", amountMinor: 100 }, { journalId: "b", date: "2026-11-01", amountMinor: 100 }];
    expect(suggestMatches([line, line], books)).toEqual(["a", null]);
    expect(statementKeys([line, line])).toEqual(["2026-12-05|100||1", "2026-12-05|100||2"]);
  });
});
