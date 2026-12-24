import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createAiGateway } from "./gateway.js";
import { createAdapterRegistry } from "../provider/index.js";
import { createCircuitBreaker } from "../provider/circuit-breaker.js";
import type { AIProviderAdapter, StructuredResult } from "../provider/index.js";
import { defineOutputSchema } from "../prompts/output.js";
import { REPAIR_NOTE, SHOP_INSTRUCTIONS_HEADER } from "../prompts/compose.js";
import type { ActivePrompt, ActivePrompts } from "../prompts/types.js";
import type { GatewayPorts, PromptCallInput, RunRecord } from "./types.js";

const AGENT = "11111111-1111-4111-8111-111111111111";
const SHOP = "22222222-2222-4222-8222-222222222222";
const SHARED_ID = "33333333-3333-4333-8333-333333333333";
const SHOP_ID = "44444444-4444-4444-8444-444444444444";

const output = defineOutputSchema({
  key: "reply_v1",
  schemaName: "reply",
  jsonSchema: { type: "object" },
  validator: z.object({ reply: z.string() }),
});
const prompt = (id: string, content: string, key = "reply_v1"): ActivePrompt => ({
  id,
  version: 2,
  content,
  contentHash: "a".repeat(64),
  outputSchemaKey: key,
});

interface Seen {
  system: string;
  user: string;
}
function setup(answers: unknown[], over: Partial<GatewayPorts> = {}) {
  const runs: RunRecord[] = [];
  const seen: Seen[] = [];
  const asked = { prompts: 0 };
  let i = 0;
  const adapter: AIProviderAdapter = {
    key: "openai",
    capabilities: {
      structuredOutput: true,
      nativeStructuredOutput: true,
      vision: false,
      audio: false,
    },
    extractStructured: async (req): Promise<StructuredResult> => {
      seen.push({ system: req.system, user: req.user });
      const data = answers[Math.min(i, answers.length - 1)];
      i += 1;
      return {
        data,
        usage: { input_tokens: 1000, output_tokens: 500 },
        model: "m",
        provider: "openai",
      };
    },
    describeImage: async () => {
      throw new Error("not used");
    },
    transcribe: async () => ({ text: "", model: "m", provider: "openai" }),
  };
  const active: ActivePrompts = {
    shared: prompt(SHARED_ID, "SHARED RULES"),
    shop: prompt(SHOP_ID, "Shop says: be brief."),
  };
  const ports: GatewayPorts = {
    isBlocked: async () => false,
    budget: async () => ({ allowed: true, currency: "USD" }),
    getRoute: async () => ({
      primary: { provider: "openai", model: "m1" },
      fallback: null,
      allowedKinds: ["customer_chat"],
      needsVision: false,
    }),
    getPrice: async () => ({
      inputPerMillionMicro: 1_000_000,
      outputPerMillionMicro: 2_000_000,
      currency: "USD",
    }),
    getActivePrompts: async () => {
      asked.prompts += 1;
      return active;
    },
    recordRun: async (r) => {
      runs.push(r);
    },
    now: () => 0,
    ...over,
  };
  const gw = createAiGateway(ports, {
    adapters: createAdapterRegistry([adapter]),
    breaker: createCircuitBreaker(),
    sleep: async () => {},
    random: () => 0,
  });
  const input: PromptCallInput<{ reply: string }> = {
    ctx: {
      scope: "shop",
      agentKind: "customer_chat",
      agentId: AGENT,
      shopId: SHOP,
      correlationId: "c1",
    },
    route: "r",
    kind: "structured",
    task: "customer_reply",
    output,
    user: "hello",
    maxOutputTokens: 100,
  };
  return { gw, runs, seen, asked, input };
}

describe("AiGateway.callPrompt", () => {
  it("uses the active prompts: shared text first, the shop's text after it, and records both ids", async () => {
    const { gw, runs, seen, input } = setup([{ reply: "hi" }]);
    const out = await gw.callPrompt(input);
    expect(out).toMatchObject({ ok: true, data: { reply: "hi" } });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.system.startsWith("SHARED RULES")).toBe(true);
    expect(seen[0]?.system).toContain(SHOP_INSTRUCTIONS_HEADER);
    expect(seen[0]?.system.endsWith("Shop says: be brief.")).toBe(true);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      status: "ok",
      sharedPromptId: SHARED_ID,
      shopPromptId: SHOP_ID,
      isRepair: false,
    });
  });

  it("works with a shared prompt alone", async () => {
    const { gw, runs, seen, input } = setup([{ reply: "hi" }], {
      getActivePrompts: async () => ({ shared: prompt(SHARED_ID, "SHARED RULES"), shop: null }),
    });
    expect((await gw.callPrompt(input)).ok).toBe(true);
    expect(seen[0]?.system).toBe("SHARED RULES");
    expect(runs[0]).toMatchObject({ sharedPromptId: SHARED_ID, shopPromptId: null });
  });

  it("no shared prompt, a failed lookup, or a lookup that throws: no call to the provider, status no_prompt, one row", async () => {
    for (const [getActivePrompts, reason] of [
      [async () => ({ shared: null, shop: prompt(SHOP_ID, "x") }), "no_shared_prompt"],
      [async () => null, "prompt_lookup"],
      [
        async () => {
          throw new Error("db");
        },
        "prompt_lookup",
      ],
    ] as [GatewayPorts["getActivePrompts"], string][]) {
      const { gw, runs, seen, input } = setup([{ reply: "x" }], { getActivePrompts });
      expect(await gw.callPrompt(input)).toMatchObject({ ok: false, status: "no_prompt", reason });
      expect(seen).toHaveLength(0);
      expect(runs.map((r) => r.status)).toEqual(["no_prompt"]);
    }
  });

  it("a prompt that names another answer format is refused before any call, and the row says which prompt it was", async () => {
    for (const active of [
      { shared: prompt(SHARED_ID, "S", "other_v1"), shop: null },
      { shared: prompt(SHARED_ID, "S"), shop: prompt(SHOP_ID, "x", "other_v1") },
    ]) {
      const { gw, runs, seen, input } = setup([{ reply: "x" }], {
        getActivePrompts: async () => active,
      });
      expect(await gw.callPrompt(input)).toMatchObject({
        ok: false,
        status: "no_prompt",
        reason: "schema_mismatch",
      });
      expect(seen).toHaveLength(0);
      expect(runs[0]).toMatchObject({ status: "no_prompt", sharedPromptId: SHARED_ID });
    }
  });

  it("the kill switch and the budget come BEFORE the prompt lookup", async () => {
    const blocked = setup([{ reply: "x" }], { isBlocked: async () => true });
    expect(await blocked.gw.callPrompt(blocked.input)).toMatchObject({ status: "blocked" });
    expect(blocked.asked.prompts).toBe(0);
    const broke = setup([{ reply: "x" }], {
      budget: async () => ({ allowed: false, currency: "USD" }),
    });
    expect(await broke.gw.callPrompt(broke.input)).toMatchObject({ status: "over_budget" });
    expect(broke.asked.prompts).toBe(0);
  });

  it("asks the database for this task, kind and shop only", async () => {
    let query: unknown;
    const { gw, input } = setup([{ reply: "x" }], {
      getActivePrompts: async (q) => {
        query = q;
        return { shared: prompt(SHARED_ID, "S"), shop: null };
      },
    });
    await gw.callPrompt(input);
    expect(query).toEqual({ shopId: SHOP, task: "customer_reply", agentKind: "customer_chat" });
  });

  it("an invalid answer gets ONE repair attempt: two rows, the second marked, the repair note added, nothing of the bad answer sent back", async () => {
    const { gw, runs, seen, input } = setup([
      { wrong: "secret provider text" },
      { reply: "fixed" },
    ]);
    const out = await gw.callPrompt(input);
    expect(out).toMatchObject({ ok: true, data: { reply: "fixed" } });
    expect(runs.map((r) => [r.status, r.isRepair])).toEqual([
      ["bad_output", false],
      ["ok", true],
    ]);
    expect(seen[0]?.user).toBe("hello");
    expect(seen[1]?.user).toBe(`hello\n\n${REPAIR_NOTE}`);
    expect(seen[1]?.user).not.toContain("secret provider text");
    expect(seen[1]?.system).toBe(seen[0]?.system);
  });

  it("a second invalid answer is returned as bad_output after exactly two calls", async () => {
    const { gw, runs, seen, input } = setup([
      { wrong: 1 },
      { wrong: 2 },
      { reply: "never reached" },
    ]);
    expect(await gw.callPrompt(input)).toMatchObject({
      ok: false,
      status: "bad_output",
      reason: "validation",
    });
    expect(seen).toHaveLength(2);
    expect(runs.map((r) => r.isRepair)).toEqual([false, true]);
  });

  it("the repair attempt is a full call with its own budget check: no budget left means no repair", async () => {
    let n = 0;
    const { gw, runs, seen, input } = setup([{ wrong: 1 }, { reply: "x" }], {
      budget: async () => ({ allowed: ++n === 1, currency: "USD" }),
    });
    expect(await gw.callPrompt(input)).toMatchObject({ ok: false, status: "over_budget" });
    expect(seen).toHaveLength(1);
    expect(runs.map((r) => r.status)).toEqual(["bad_output", "over_budget"]);
  });

  it("no repair for a refusal or a provider failure, only for bad output", async () => {
    const refused = setup([{ reply: "x" }], { getRoute: async () => null });
    await refused.gw.callPrompt(refused.input);
    expect(refused.runs).toHaveLength(1);
  });
});

describe("AiGateway.call is unchanged for callers that bring their own system text", () => {
  it("never asks for prompts and records no prompt ids", async () => {
    const { gw, runs, asked, input } = setup([{ reply: "hi" }]);
    const { task: _task, output: _output, ...rest } = input;
    const out = await gw.call({
      ...rest,
      system: "OWN",
      schema: { type: "object" },
      schemaName: "x",
      validator: z.object({ reply: z.string() }),
    });
    expect(out.ok).toBe(true);
    expect(asked.prompts).toBe(0);
    expect(runs[0]).toMatchObject({ sharedPromptId: null, shopPromptId: null, isRepair: false });
  });
});
