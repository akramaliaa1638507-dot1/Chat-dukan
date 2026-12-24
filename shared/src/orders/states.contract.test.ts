import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ORDER_STATUSES, ORDER_TRANSITION_PAIRS } from "./states.js";

// Phase 98: the contract test of docs/02 section 17 for the order state machine. The code table must be the table of docs/02 section 8, move by move,
// and the statuses must be the statuses of docs/01 section 8. When one is edited without the other, this fails.
const doc = readFileSync(
  new URL("../../../docs/02-api-and-event-contracts.md", import.meta.url),
  "utf8",
);
const section = doc.slice(
  doc.indexOf("## 8. Order state machine"),
  doc.indexOf("## 9. Payment state machine"),
);

describe("order state machine contract", () => {
  it("the statuses line of docs/02 is the list of the code, in order", () => {
    const line = section.split("\n").find((l) => l.startsWith("Statuses:")) ?? "";
    expect([...line.matchAll(/`([a-z_]+)`/g)].map((m) => m[1])).toEqual([...ORDER_STATUSES]);
  });
  it("every row of the table of docs/02 is a move of the code, and every move of the code is a row", () => {
    const rows = section
      .split("\n")
      .filter((l) => /^\| (\(none\)|`[a-z_]+`) \| `[a-z_]+` \|/.test(l));
    const pairs = rows.map((l) => {
      const cells = l.split("|").map((c) => c.trim());
      const from = cells[1] === "(none)" ? "-" : (cells[1] ?? "").replace(/`/g, "");
      return `${from}>${(cells[2] ?? "").replace(/`/g, "")}`;
    });
    expect(pairs.sort()).toEqual([...ORDER_TRANSITION_PAIRS].sort());
  });
  it("docs/01 lists the same statuses for the database check", () => {
    const db = readFileSync(
      new URL("../../../docs/01-database-design.md", import.meta.url),
      "utf8",
    );
    const line =
      (
        db.split("\n").find((l) => l.startsWith("Order statuses (transitions in doc 02):")) ?? ""
      ).split(". ")[0] ?? "";
    expect([...line.matchAll(/`([a-z_]+)`/g)].map((m) => m[1])).toEqual([...ORDER_STATUSES]);
  });
});
