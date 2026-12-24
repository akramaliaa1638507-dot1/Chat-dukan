import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineOutputSchema } from "./output.js";
import {
  composeSystemText,
  REPAIR_NOTE,
  SHOP_INSTRUCTIONS_HEADER,
  withRepairNote,
} from "./compose.js";
import {
  caseMatches,
  defineEvalSet,
  evalSetHash,
  evaluateVersion,
  runEvaluation,
} from "./evaluation.js";
import type { AskFn, EvalPorts, EvalResult, EvalSet } from "./evaluation.js";
import type { ActivePrompt } from "./types.js";

const output = defineOutputSchema({
  key: "reply_v1",
  schemaName: "reply",
  jsonSchema: { type: "object" },
  validator: z.object({ intent: z.string(), reply: z.string() }),
});
const prompt = (content: string): ActivePrompt => ({
  id: "33333333-3333-4333-8333-333333333333",
  version: 1,
  content,
  contentHash: "a".repeat(64),
  outputSchemaKey: "reply_v1",
});

describe("defineOutputSchema", () => {
  it("accepts a good definition and refuses a bad key, a bad name or a schema that is not an object", () => {
    expect(output.key).toBe("reply_v1");
    const v = z.object({});
    expect(() =>
      defineOutputSchema({
        key: "Bad Key",
        schemaName: "x",
        jsonSchema: { type: "object" },
        validator: v,
      }),
    ).toThrow();
    expect(() =>
      defineOutputSchema({
        key: "k",
        schemaName: "bad name",
        jsonSchema: { type: "object" },
        validator: v,
      }),
    ).toThrow();
    expect(() =>
      defineOutputSchema({
        key: "k",
        schemaName: "x",
        jsonSchema: { type: "array" },
        validator: v,
      }),
    ).toThrow();
  });
});

describe("composeSystemText", () => {
  it("is the shared text alone when the shop has none", () => {
    expect(composeSystemText(prompt("RULES"), null)).toBe("RULES");
  });
  it("puts the shop text AFTER the shared text under a lower priority label", () => {
    const t = composeSystemText(prompt("RULES"), prompt("Never discount."));
    expect(t.startsWith("RULES")).toBe(true);
    expect(t.indexOf(SHOP_INSTRUCTIONS_HEADER)).toBeGreaterThan(t.indexOf("RULES"));
    expect(t.endsWith("Never discount.")).toBe(true);
    expect(SHOP_INSTRUCTIONS_HEADER).toMatch(/lower priority/);
  });
  it("the repair note is added to the user text and carries nothing of an answer", () => {
    expect(withRepairNote("hello")).toBe(`hello\n\n${REPAIR_NOTE}`);
  });
});

const set = defineEvalSet({
  key: "reply_basic",
  output,
  thresholdMilli: 750,
  cases: [
    { id: "c1", user: "price of rice?", equals: { intent: "price" } },
    { id: "c2", user: "hello", includes: { reply: "welcome" } },
    { id: "c3", user: "where is my order", equals: { intent: "order_status" } },
    { id: "c4", user: "bye", equals: { intent: "goodbye" } },
  ],
});

describe("defineEvalSet and the hash", () => {
  it("refuses bad sets", () => {
    const base = {
      key: "s",
      output,
      thresholdMilli: 900,
      cases: [{ id: "a", user: "u", equals: { x: 1 } }],
    };
    expect(() => defineEvalSet({ ...base, thresholdMilli: 0 })).toThrow();
    expect(() => defineEvalSet({ ...base, thresholdMilli: 1001 })).toThrow();
    expect(() => defineEvalSet({ ...base, cases: [] })).toThrow();
    expect(() =>
      defineEvalSet({
        ...base,
        cases: [
          { id: "a", user: "u", equals: { x: 1 } },
          { id: "a", user: "v", equals: { x: 1 } },
        ],
      }),
    ).toThrow();
    expect(() => defineEvalSet({ ...base, cases: [{ id: "a", user: "u" }] })).toThrow();
  });
  it("the hash is stable and changes when a case or the threshold changes", () => {
    expect(evalSetHash(set)).toMatch(/^[0-9a-f]{64}$/);
    expect(evalSetHash(set)).toBe(evalSetHash({ ...set }));
    expect(evalSetHash(set)).not.toBe(evalSetHash({ ...set, thresholdMilli: 700 }));
    expect(evalSetHash(set)).not.toBe(evalSetHash({ ...set, cases: [...set.cases.slice(1)] }));
  });
});

describe("caseMatches", () => {
  it("equals is exact, includes ignores case, anything not an object fails", () => {
    expect(
      caseMatches({ intent: "price" }, { id: "a", user: "u", equals: { intent: "price" } }),
    ).toBe(true);
    expect(
      caseMatches({ intent: "Price" }, { id: "a", user: "u", equals: { intent: "price" } }),
    ).toBe(false);
    expect(caseMatches({ n: 1 }, { id: "a", user: "u", equals: { n: "1" } })).toBe(false);
    expect(caseMatches({}, { id: "a", user: "u", equals: { intent: "price" } })).toBe(false);
    expect(
      caseMatches(
        { reply: "WELCOME to the shop" },
        { id: "a", user: "u", includes: { reply: "welcome" } },
      ),
    ).toBe(true);
    expect(caseMatches({ reply: 5 }, { id: "a", user: "u", includes: { reply: "5" } })).toBe(false);
    for (const bad of [null, "x", 3, [1]])
      expect(caseMatches(bad, { id: "a", user: "u", equals: { a: 1 } })).toBe(false);
  });
});

const answers =
  (m: Record<string, unknown>): AskFn =>
  async ({ user }) =>
    user in m ? { ok: true, data: m[user] } : { ok: false, stop: false, reason: "bad_output" };

describe("runEvaluation", () => {
  it("passes at the threshold: 3 of 4 is 750", async () => {
    const ask = answers({
      "price of rice?": { intent: "price" },
      hello: { reply: "Welcome!" },
      "where is my order": { intent: "order_status" },
      bye: { intent: "other" },
    });
    expect(await runEvaluation(ask, "TEXT", set)).toEqual({
      outcome: "passed",
      casesTotal: 4,
      casesPassed: 3,
      scoreMilli: 750,
      errorReason: null,
    });
  });
  it("fails under the threshold, and an invalid answer is a failed case, not a stop", async () => {
    const ask = answers({ "price of rice?": { intent: "price" } });
    expect(await runEvaluation(ask, "TEXT", set)).toMatchObject({
      outcome: "failed",
      casesTotal: 4,
      casesPassed: 1,
      scoreMilli: 250,
    });
  });
  it("a stop (kill switch, budget, no route) ends the run as error and counts only the cases asked", async () => {
    let n = 0;
    const ask: AskFn = async () =>
      ++n < 3
        ? { ok: true, data: { intent: "price" } }
        : { ok: false, stop: true, reason: "budget" };
    expect(await runEvaluation(ask, "TEXT", set)).toMatchObject({
      outcome: "error",
      casesTotal: 2,
      errorReason: "budget",
    });
  });
  it("sends the prompt text as the system text of every case", async () => {
    const seen: string[] = [];
    await runEvaluation(
      async ({ system }) => {
        seen.push(system);
        return { ok: true, data: {} };
      },
      "THE TEXT",
      set,
    );
    expect(seen).toEqual(["THE TEXT", "THE TEXT", "THE TEXT", "THE TEXT"]);
  });
});

describe("evaluateVersion", () => {
  const SHOP = "22222222-2222-4222-8222-222222222222";
  const version = { id: "33333333-3333-4333-8333-333333333333", shopId: SHOP, content: "TEXT" };
  function ports() {
    const log: string[] = [];
    const finished: EvalResult[] = [];
    const p: EvalPorts = {
      start: async (a) => {
        log.push(`start ${a.setKey} ${a.thresholdMilli} ${a.setHash.length}`);
        return "run-1";
      },
      finish: async (a) => {
        log.push(`finish ${a.runId}`);
        finished.push(a.result);
      },
    };
    return { p, log, finished };
  }
  it("starts a pending run, asks, then writes exactly one result", async () => {
    const { p, log, finished } = ports();
    const out = await evaluateVersion(
      {
        ports: p,
        ask: answers({
          "price of rice?": { intent: "price" },
          hello: { reply: "welcome" },
          "where is my order": { intent: "order_status" },
          bye: { intent: "goodbye" },
        }),
      },
      version,
      set,
    );
    expect(out.runId).toBe("run-1");
    expect(out.result.outcome).toBe("passed");
    expect(log).toEqual(["start reply_basic 750 64", "finish run-1"]);
    expect(finished).toHaveLength(1);
  });
  it("never leaves a run pending: an unexpected error ends it as error", async () => {
    const { p, finished } = ports();
    const out = await evaluateVersion(
      {
        ports: p,
        ask: async () => {
          throw new Error("boom");
        },
      },
      version,
      set,
    );
    expect(out.result).toMatchObject({ outcome: "error", errorReason: "unexpected" });
    expect(finished).toHaveLength(1);
  });
  it("does not ask anything when the run cannot be started", async () => {
    let asked = 0;
    const p: EvalPorts = {
      start: async () => {
        throw new Error("not found");
      },
      finish: async () => {},
    };
    await expect(
      evaluateVersion(
        {
          ports: p,
          ask: async () => {
            asked += 1;
            return { ok: true, data: {} };
          },
        },
        version,
        set as EvalSet<unknown>,
      ),
    ).rejects.toThrow();
    expect(asked).toBe(0);
  });
});
