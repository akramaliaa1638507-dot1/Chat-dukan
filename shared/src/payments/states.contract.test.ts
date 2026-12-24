import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PAYMENT_STATUSES, PAYMENT_TRANSITIONS, VERIFICATION_LEVELS } from "./states.js";

// Phase 103: the contract test of docs/02 section 17 for the payment state machine. The code table must be the table of docs/02 section 9 (pair,
// methods and actors), and the statuses must be the statuses of docs/02 and docs/01. When one is edited without the other, this fails.
const doc = readFileSync(
  new URL("../../../docs/02-api-and-event-contracts.md", import.meta.url),
  "utf8",
);
const section = doc.slice(doc.indexOf("## 9. Payment state machine"), doc.indexOf("## 10."));
const tokens = (s: string): string[] => [...s.matchAll(/`([a-z_]+)`/g)].map((m) => m[1] as string);

describe("payment state machine contract", () => {
  it("the statuses and the verification levels of docs/02 are the lists of the code, in order", () => {
    const line = section.split("\n").find((l) => l.startsWith("Statuses:")) ?? "";
    const [st, ver] = line.split("Verification levels:");
    expect(tokens(st ?? "")).toEqual([...PAYMENT_STATUSES]);
    expect(tokens(ver ?? "")).toEqual([...VERIFICATION_LEVELS]);
  });
  it("every row of the move table of docs/02 is a move of the code with the same methods and actors, and every move is a row", () => {
    const rows = section
      .split("\n")
      .filter((l) => /^\| (\(none\)|`[a-z_]+`) \| `[a-z_]+` \|/.test(l));
    const fromDoc = rows.map((l) => {
      const c = l.split("|").map((x) => x.trim());
      const from = c[1] === "(none)" ? "-" : tokens(c[1] ?? "")[0];
      return `${from}>${tokens(c[2] ?? "")[0]}|${tokens(c[3] ?? "")
        .sort()
        .join(",")}|${tokens(c[4] ?? "")
        .sort()
        .join(",")}`;
    });
    const fromCode = PAYMENT_TRANSITIONS.map(
      (t) =>
        `${t.from ?? "-"}>${t.to}|${[...t.methods].sort().join(",")}|${[...t.actors].sort().join(",")}`,
    );
    expect(fromDoc.sort()).toEqual(fromCode.sort());
  });
  it("docs/01 lists the same statuses for the database check", () => {
    const db = readFileSync(
      new URL("../../../docs/01-database-design.md", import.meta.url),
      "utf8",
    );
    const row = db.split("\n").find((l) => l.startsWith("| `payments` |")) ?? "";
    const m = row.match(/`status` \(([^)]*)\)/);
    expect(tokens(m?.[1] ?? "")).toEqual([...PAYMENT_STATUSES]);
  });
});
