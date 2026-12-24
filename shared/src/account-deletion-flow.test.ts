import { describe, expect, it } from "vitest";
import {
  buildChoices,
  buildRequest,
  confirmWordOk,
  daysLeft,
  dueDateLabel,
} from "./account-deletion-flow.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const M = "33333333-3333-4333-8333-333333333333";
const shops = [
  { shop_id: A, candidates: [{ user_id: M }] },
  { shop_id: B, candidates: [] },
];

describe("account deletion flow rules", () => {
  it("no choices are built until every shop has a pick", () => {
    expect(buildChoices(shops, {})).toBeNull();
    expect(buildChoices(shops, { [A]: { choice: "close" } })).toBeNull();
  });
  it("close and transfer build the request choices; a person with no shops builds an empty list", () => {
    expect(
      buildChoices(shops, {
        [A]: { choice: "transfer", newOwnerUserId: M },
        [B]: { choice: "close" },
      }),
    ).toEqual([
      { shop_id: A, choice: "transfer", new_owner_user_id: M },
      { shop_id: B, choice: "close" },
    ]);
    expect(buildChoices([], {})).toEqual([]);
  });
  it("a transfer to someone who is not a candidate of that shop is refused", () => {
    expect(
      buildChoices(shops, {
        [A]: { choice: "transfer", newOwnerUserId: B },
        [B]: { choice: "close" },
      }),
    ).toBeNull();
    expect(
      buildChoices(shops, {
        [A]: { choice: "close" },
        [B]: { choice: "transfer", newOwnerUserId: M },
      }),
    ).toBeNull();
  });
  it("only the exact word DELETE confirms", () => {
    expect(confirmWordOk("DELETE")).toBe(true);
    expect(confirmWordOk(" DELETE ")).toBe(true);
    for (const w of ["delete", "Delete", "DELET", "DELETE ME", ""])
      expect(confirmWordOk(w), w).toBe(false);
    expect(buildRequest([], "delete")).toBeNull();
    expect(buildRequest([], "DELETE")).toEqual({ choices: [], confirm: "DELETE" });
  });
  it("days left round up and never go below zero", () => {
    const now = new Date("2026-12-22T10:00:00Z");
    expect(daysLeft("2027-01-05T10:00:00Z", now)).toBe(14);
    expect(daysLeft("2027-01-05T10:00:01Z", now)).toBe(15);
    expect(daysLeft("2026-12-20T10:00:00Z", now)).toBe(0);
    expect(daysLeft("nonsense", now)).toBe(0);
  });
  it("the date label never throws", () => {
    expect(dueDateLabel("nonsense", "en")).toBe("");
    expect(dueDateLabel("2027-01-05T10:00:00Z", "en")).toContain("2027");
    expect(dueDateLabel("2027-01-05T10:00:00Z", "not a locale!!")).toMatch(/2027/);
  });
});
