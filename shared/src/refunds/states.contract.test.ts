import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  REFUND_ACTORS,
  REFUND_MODES,
  REFUND_REASONS,
  REFUND_REQUESTERS,
  REFUND_STATUSES,
  REFUND_TRANSITIONS,
} from "./states.js";
import { RETURN_OUTCOMES, RETURN_STATUSES, RETURN_TRANSITIONS } from "../returns/states.js";

// Phase 110: the contract test of docs/02 section 17 for the refund and return rules. The code tables must be the tables of docs/02 section 75
// (pair, modes, actors), and the lists must be the lists of docs/02 and, for the refund statuses, of docs/01. When one is edited without the other, this fails.
const doc = readFileSync(
  new URL("../../../docs/02-api-and-event-contracts.md", import.meta.url),
  "utf8",
);
const start = doc.indexOf("## 75. Refund and return rules");
const end = doc.indexOf("\n## 76.");
const section = doc.slice(start, end === -1 ? undefined : end);
const refundPart = section.slice(section.indexOf("### 75.1"), section.indexOf("### 75.2"));
const returnPart = section.slice(section.indexOf("### 75.2"));
const tokens = (s: string): string[] => [...s.matchAll(/`([a-z_]+)`/g)].map((m) => m[1] as string);
const listAfter = (label: string): string[] =>
  tokens((section.match(new RegExp(`${label}: ([^.]*)\\.`)) ?? [])[1] ?? "");
const rows = (part: string): string[][] =>
  part
    .split("\n")
    .filter((l) => /^\| (\(none\)|`[a-z_]+`) \| `[a-z_]+` \|/.test(l))
    .map((l) => l.split("|").map((x) => x.trim()));

describe("refund and return contract", () => {
  it("the lists of docs/02 are the lists of the code, in order", () => {
    expect(listAfter("Refund statuses")).toEqual([...REFUND_STATUSES]);
    expect(listAfter("Refund requesters")).toEqual([...REFUND_REQUESTERS]);
    expect(listAfter("Refund modes")).toEqual([...REFUND_MODES]);
    expect(listAfter("Return statuses")).toEqual([...RETURN_STATUSES]);
    expect(listAfter("Return outcomes")).toEqual([...RETURN_OUTCOMES]);
    expect(listAfter("Refund reasons")).toEqual([...REFUND_REASONS]);
    expect([...REFUND_ACTORS].sort()).toEqual([...REFUND_REQUESTERS].sort());
  });
  it("every row of the refund move table is a move of the code with the same modes and actors, and every move is a row", () => {
    const fromDoc = rows(refundPart).map(
      (c) =>
        `${c[1] === "(none)" ? "-" : tokens(c[1] ?? "")[0]}>${tokens(c[2] ?? "")[0]}|${tokens(
          c[3] ?? "",
        )
          .sort()
          .join(",")}|${tokens(c[4] ?? "")
          .sort()
          .join(",")}`,
    );
    const fromCode = REFUND_TRANSITIONS.map(
      (t) =>
        `${t.from ?? "-"}>${t.to}|${[...t.modes].sort().join(",")}|${[...t.actors].sort().join(",")}`,
    );
    expect(fromDoc.length).toBe(8);
    expect(fromDoc.sort()).toEqual(fromCode.sort());
  });
  it("every row of the return move table is a move of the code with the same actors, and every move is a row", () => {
    const fromDoc = rows(returnPart).map(
      (c) =>
        `${c[1] === "(none)" ? "-" : tokens(c[1] ?? "")[0]}>${tokens(c[2] ?? "")[0]}|${tokens(
          c[3] ?? "",
        )
          .sort()
          .join(",")}`,
    );
    const fromCode = RETURN_TRANSITIONS.map(
      (t) => `${t.from ?? "-"}>${t.to}|${[...t.actors].sort().join(",")}`,
    );
    expect(fromDoc.length).toBe(6);
    expect(fromDoc.sort()).toEqual(fromCode.sort());
  });
  it("docs/01 lists the same refund statuses for the database check", () => {
    const db = readFileSync(
      new URL("../../../docs/01-database-design.md", import.meta.url),
      "utf8",
    );
    const row = db.split("\n").find((l) => l.startsWith("| `refunds` |")) ?? "";
    const m = row.match(/`status` \(([^)]*)\)/);
    expect(tokens(m?.[1] ?? "")).toEqual([...REFUND_STATUSES]);
  });
  it("the payment contract test still finds its own table: section 9 holds no refund move table rows of section 75", () => {
    const pay = doc.slice(doc.indexOf("## 9. Payment state machine"), doc.indexOf("## 10."));
    expect(pay.includes("### 75")).toBe(false);
  });
});
