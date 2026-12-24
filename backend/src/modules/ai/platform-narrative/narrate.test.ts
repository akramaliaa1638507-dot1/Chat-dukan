import { describe, expect, it } from "vitest";
import { createNarrator } from "./narrate.js";
import { tables } from "./fixtures.test-support.js";
import type { AiGateway, GatewayOutcome } from "../gateway/index.js";

// Phase 94: the narrator calls the gateway once as the platform Company AI and judges the answer with the consistency check.
const AGENT = "33333333-3333-4333-8333-333333333333";
const who = { agentId: AGENT, correlationId: "report-1" };

function fake(answer: () => Promise<GatewayOutcome<unknown>>) {
  const calls: Parameters<AiGateway["callPrompt"]>[0][] = [];
  const gateway = {
    callPrompt: (async (input: Parameters<AiGateway["callPrompt"]>[0]) => {
      calls.push(input);
      return answer();
    }) as AiGateway["callPrompt"],
  };
  return { gateway, calls };
}
const okAnswer =
  (headline: string, points: string[]) => async (): Promise<GatewayOutcome<unknown>> => ({
    ok: true,
    data: { headline, points },
    usage: { input_tokens: 1, output_tokens: 1 },
    costMicro: 1,
    provider: "openai",
    model: "m",
    routeUsed: "primary",
  });

describe("createNarrator", () => {
  it("makes ONE platform call (no shop, company kind, report_narrative task and route) and returns the composed text when the check accepts it", async () => {
    const { gateway, calls } = fake(
      okAnswer("Costs were steady", ["120 runs on 2026-12-01.", "Failed share was 2.5%."]),
    );
    const out = await createNarrator({ gateway }).narrate(tables(), who);
    expect(out).toEqual({
      narrative: "Costs were steady\n\n- 120 runs on 2026-12-01.\n- Failed share was 2.5%.",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      task: "report_narrative",
      route: "report_narrative",
      kind: "structured",
      maxOutputTokens: 1200,
    });
    expect(calls[0]!.ctx).toEqual({
      scope: "platform",
      agentKind: "company_assistant",
      agentId: AGENT,
      shopId: null,
      correlationId: "report-1",
    });
    expect(calls[0]!.output.key).toBe("report_narrative_v1");
    expect(calls[0]!.user.split("\n")[0]).toBe(
      "Figures of one platform report. Write the narrative from these figures only.",
    );
  });
  it("a narrative with an invented figure is not returned: tables only, with the reason", async () => {
    const { gateway } = fake(okAnswer("Costs rose", ["Cost was 3,000,000."]));
    expect(await createNarrator({ gateway }).narrate(tables(), who)).toEqual({
      narrative: null,
      reason: "check:figure_not_in_tables",
    });
  });
  it("a refusal or failure of the gateway gives no narrative and a short reason", async () => {
    const refused = fake(async () => ({ ok: false, status: "over_budget", reason: "budget" }));
    expect(await createNarrator({ gateway: refused.gateway }).narrate(tables(), who)).toEqual({
      narrative: null,
      reason: "over_budget:budget",
    });
    const noPrompt = fake(async () => ({
      ok: false,
      status: "no_prompt",
      reason: "no_shared_prompt",
    }));
    expect(await createNarrator({ gateway: noPrompt.gateway }).narrate(tables(), who)).toEqual({
      narrative: null,
      reason: "no_prompt:no_shared_prompt",
    });
    const thrown = fake(async () => {
      throw new Error("boom");
    });
    expect(await createNarrator({ gateway: thrown.gateway }).narrate(tables(), who)).toEqual({
      narrative: null,
      reason: "gateway_error",
    });
  });
  it("a report too large for a model makes no call at all", async () => {
    const huge = tables({
      sections: [
        {
          key: "s",
          title: "S",
          basis: "estimate",
          columns: ["a"],
          truncated: false,
          rows: [["q".repeat(50_000)]],
        },
      ],
    });
    const { gateway, calls } = fake(okAnswer("x", ["y"]));
    expect(await createNarrator({ gateway }).narrate(huge, who)).toEqual({
      narrative: null,
      reason: "input_too_large",
    });
    expect(calls).toHaveLength(0);
  });
  it("the check judges the rows the model saw: a figure from a cut row is refused", async () => {
    const rows = Array.from({ length: 100 }, (_, i) => [i + 1000]);
    const t = tables({
      sections: [
        { key: "s", title: "S", basis: "estimate", columns: ["n"], truncated: false, rows },
      ],
    });
    const seen = fake(okAnswer("h", ["Value 1000 appears."]));
    expect(await createNarrator({ gateway: seen.gateway }).narrate(t, who)).toEqual({
      narrative: "h\n\n- Value 1000 appears.",
    });
    const unseen = fake(okAnswer("h", ["Value 1099 appears."]));
    expect(await createNarrator({ gateway: unseen.gateway }).narrate(t, who)).toEqual({
      narrative: null,
      reason: "check:figure_not_in_tables",
    });
  });
});
