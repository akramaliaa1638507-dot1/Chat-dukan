import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DELIVERY_ACTORS,
  DELIVERY_FAILURE_REASONS,
  DELIVERY_METHODS,
  DELIVERY_STATUSES,
  DELIVERY_TRANSITIONS,
} from "./states.js";

// Phase 115: the contract test of docs/02 section 76. The code table must be the table of docs/02 section 76.1 (pair, methods, actors), and the lists must be
// the lists of docs/02. When one is edited without the other, this fails.
const doc = readFileSync(
  new URL("../../../docs/02-api-and-event-contracts.md", import.meta.url),
  "utf8",
);
const section = doc.slice(doc.indexOf("## 76. Delivery and cash on delivery rules"));
const tokens = (s: string): string[] => [...s.matchAll(/`([a-z_]+)`/g)].map((m) => m[1] as string);
const listAfter = (label: string): string[] =>
  tokens((section.match(new RegExp(`${label}: ([^.]*)\\.`)) ?? [])[1] ?? "");
const rows = section
  .split("\n")
  .filter((l) => /^\| (\(none\)|`[a-z_]+`) \| `[a-z_]+` \|/.test(l))
  .map((l) => l.split("|").map((x) => x.trim()));

describe("delivery contract", () => {
  it("the lists of docs/02 are the lists of the code, in order", () => {
    expect(listAfter("Delivery statuses")).toEqual([...DELIVERY_STATUSES]);
    expect(listAfter("Delivery methods")).toEqual([...DELIVERY_METHODS]);
    expect(listAfter("Delivery actors")).toEqual([...DELIVERY_ACTORS]);
    expect(listAfter("Failure reasons")).toEqual([...DELIVERY_FAILURE_REASONS]);
  });
  it("every row of the move table is a move of the code with the same methods and actors, and every move is a row", () => {
    const fromDoc = rows.map(
      (c) =>
        `${c[1] === "(none)" ? "-" : tokens(c[1] ?? "")[0]}>${tokens(c[2] ?? "")[0]}|${tokens(
          c[3] ?? "",
        )
          .sort()
          .join(",")}|${tokens(c[4] ?? "")
          .sort()
          .join(",")}`,
    );
    const fromCode = DELIVERY_TRANSITIONS.map(
      (t) =>
        `${t.from ?? "-"}>${t.to}|${[...t.methods].sort().join(",")}|${[...t.actors].sort().join(",")}`,
    );
    expect(fromDoc.length).toBe(29);
    expect(fromDoc.sort()).toEqual(fromCode.sort());
  });
  it("the payment table of section 9 and the refund tables of section 75 are not disturbed by this section", () => {
    const pay = doc.slice(doc.indexOf("## 9. Payment state machine"), doc.indexOf("## 10."));
    expect(pay.includes("## 76")).toBe(false);
    const refunds = doc.slice(doc.indexOf("## 75. Refund and return rules"), doc.indexOf("## 76."));
    expect(refunds.includes("`in_transit`")).toBe(false);
  });
});
