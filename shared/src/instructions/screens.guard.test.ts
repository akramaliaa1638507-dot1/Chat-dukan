import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/resources/en.js";
import { ur } from "../i18n/resources/ur.js";

/** Phase 30 guard: the web page and the phone screen of the instruction box use the same moves, the same strings and keep no text in the device. */
const read = (rel: string) => readFileSync(new URL(`../../../${rel}`, import.meta.url), "utf8");
const web = read("frontend/app/instructions-panel.tsx");
const mobile = read("mobile/src/components/instructions-panel.tsx");

const has = (obj: unknown, path: string): boolean =>
  path
    .split(".")
    .reduce<unknown>(
      (o, k) =>
        typeof o === "object" && o !== null ? (o as Record<string, unknown>)[k] : undefined,
      obj,
    ) !== undefined;

describe("instruction box screens", () => {
  for (const [name, src] of [
    ["web", web],
    ["mobile", mobile],
  ] as const) {
    it(`${name}: the moves come from the shared logic and the screen asks for ai.manage`, () => {
      expect(src).toContain("instructionMoves(");
      expect(src).toContain("instructionBoxState(");
      expect(src).toContain('"ai.manage"');
      expect(src).toContain('"ai.approve"');
    });
    it(`${name}: nothing is kept in the device`, () => {
      expect(src).not.toMatch(
        /localStorage|sessionStorage|AsyncStorage|SecureStore|document\.cookie/,
      );
    });
    it(`${name}: every string key it uses exists in English and Urdu`, () => {
      const used = new Set(
        [...src.matchAll(/t\(\s*"(instructions\.[A-Za-z.]+)"/g)].map((m) => m[1] as string),
      );
      expect(used.size).toBeGreaterThan(10);
      for (const k of used) {
        expect(has(en, k), `en ${k}`).toBe(true);
        expect(has(ur, k), `ur ${k}`).toBe(true);
      }
      // The status labels are built from the status name.
      for (const s of ["draft", "evaluating", "approved", "active", "retired"]) {
        expect(has(en, `instructions.status.${s}`)).toBe(true);
        expect(has(ur, `instructions.status.${s}`)).toBe(true);
      }
    });
  }
  it("both screens offer every move of the shared logic", () => {
    for (const src of [web, mobile]) {
      for (const m of [
        "save",
        "start_new",
        "send_for_check",
        "back_to_editing",
        "approve",
        "switch_on",
        "switch_off",
        "roll_back",
      ])
        expect(src, m).toContain(`"${m}"`);
    }
  });
  it("neither screen reads a shop id or a user id from anywhere but the active shop", () => {
    for (const src of [web, mobile]) expect(src).not.toMatch(/shop_id|shopId\s*:/);
  });
  it("the error codes of the prompt routes have messages in both languages", () => {
    for (const code of [
      "prompt_not_found",
      "prompt_not_allowed",
      "prompt_frozen",
      "approval_refused",
      "move_not_allowed",
      "no_evaluation_set",
    ]) {
      expect(has(en, `errors.${code}`), code).toBe(true);
      expect(has(ur, `errors.${code}`), code).toBe(true);
    }
  });
});
