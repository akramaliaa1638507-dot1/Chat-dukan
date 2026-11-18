import { describe, expect, it } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { OnboardingFrozenError, pgOnboardingRepo } from "./repo.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function script(reply: () => { rows: Record<string, unknown>[] } | Error) {
  const calls: { text: string; values: unknown[] }[] = [];
  const q: Queryable = {
    query: (text, values) => {
      calls.push({ text, values: values ?? [] });
      const r = reply();
      return r instanceof Error
        ? Promise.reject(r)
        : Promise.resolve({ rows: r.rows as never[], rowCount: r.rows.length });
    },
  };
  return { q, calls };
}

describe("pgOnboardingRepo (parameters and mapping, not the SQL itself)", () => {
  it("load: null without a row, dates as text", async () => {
    expect(await pgOnboardingRepo.load(script(() => ({ rows: [] })).q, SHOP)).toBeNull();
    const s = script(() => ({
      rows: [
        { answers: { ai: { provider: "openai" } }, completed_at: new Date("2026-11-04T10:00:00Z") },
      ],
    }));
    expect(await pgOnboardingRepo.load(s.q, SHOP)).toEqual({
      answers: { ai: { provider: "openai" } },
      completedAt: "2026-11-04T10:00:00.000Z",
    });
    expect(s.calls[0]!.values).toEqual([SHOP]);
  });

  it("saveAnswer: merges one step by name with the value as JSON", async () => {
    const s = script(() => ({
      rows: [{ answers: { ai: { provider: "google" } }, completed_at: null }],
    }));
    const r = await pgOnboardingRepo.saveAnswer(s.q, SHOP, "ai", { provider: "google" });
    expect(s.calls[0]!.values).toEqual([SHOP, "ai", '{"provider":"google"}']);
    expect(s.calls[0]!.text).toContain("answers || jsonb_build_object");
    expect(r.completedAt).toBeNull();
  });

  it("maps the database's 'completed' error (CD040) to OnboardingFrozenError, other errors pass through", async () => {
    const frozen = script(() => Object.assign(new Error("completed"), { code: "CD040" }));
    await expect(pgOnboardingRepo.saveAnswer(frozen.q, SHOP, "ai", {})).rejects.toBeInstanceOf(
      OnboardingFrozenError,
    );
    await expect(pgOnboardingRepo.markComplete(frozen.q, SHOP, USER, {})).rejects.toBeInstanceOf(
      OnboardingFrozenError,
    );
    await expect(pgOnboardingRepo.finishShop(frozen.q, SHOP, "ur", "PKR")).rejects.toBeInstanceOf(
      OnboardingFrozenError,
    );
    const other = script(() => Object.assign(new Error("boom"), { code: "XX000" }));
    await expect(pgOnboardingRepo.saveAnswer(other.q, SHOP, "ai", {})).rejects.toThrow("boom");
  });

  it("terms acceptance writes two member consent rows naming the person, in the app", async () => {
    const s = script(() => ({ rows: [] }));
    await pgOnboardingRepo.recordTermsAcceptance(s.q, SHOP, USER, {
      terms: "terms-draft-1",
      privacy: "privacy-draft-1",
    });
    expect(s.calls.map((c) => c.values)).toEqual([
      [SHOP, USER, "terms", "terms-draft-1"],
      [SHOP, USER, "privacy_notice", "privacy-draft-1"],
    ]);
    expect(s.calls[0]!.text).toContain("'member'");
    expect(s.calls[0]!.text).toContain("'merchant_recorded'");
  });

  it("finishShop calls the one controlled function with shop, language and currency", async () => {
    const s = script(() => ({ rows: [] }));
    await pgOnboardingRepo.finishShop(s.q, SHOP, "ur", "PKR");
    expect(s.calls[0]!.text).toContain("private.complete_onboarding");
    expect(s.calls[0]!.values).toEqual([SHOP, "ur", "PKR"]);
  });
});
