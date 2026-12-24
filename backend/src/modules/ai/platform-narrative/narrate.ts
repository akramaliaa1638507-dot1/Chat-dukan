import type { AiGateway } from "../gateway/index.js";
import type { ReportTables } from "../platform-reports/index.js";
import { checkNarrative } from "./consistency.js";
import { NarrativeInputTooLarge, narrativeUserText, tablesForModel } from "./input.js";
import { NARRATIVE_OUTPUT, NARRATIVE_ROUTE, NARRATIVE_TASK, composeNarrative } from "./schema.js";

/**
 * Phase 94: the report narrative. ONE gateway call as the platform Company AI (no shop, platform budget in USD, platform run row), then the
 * consistency check. It never throws and never stores anything: the caller stores an accepted narrative and otherwise sends the tables only.
 */
export type NarrativeOutcome = { narrative: string } | { narrative: null; reason: string };

export interface Narrator {
  narrate(
    tables: ReportTables,
    who: { agentId: string; correlationId: string },
  ): Promise<NarrativeOutcome>;
}

export const NARRATIVE_MAX_OUTPUT_TOKENS = 1200;

export function createNarrator(deps: { gateway: Pick<AiGateway, "callPrompt"> }): Narrator {
  return {
    async narrate(tables, who): Promise<NarrativeOutcome> {
      let shown: ReportTables;
      try {
        shown = tablesForModel(tables);
      } catch (e) {
        return {
          narrative: null,
          reason: e instanceof NarrativeInputTooLarge ? "input_too_large" : "input_failed",
        };
      }
      let out;
      try {
        out = await deps.gateway.callPrompt({
          ctx: {
            scope: "platform",
            agentKind: "company_assistant",
            agentId: who.agentId,
            shopId: null,
            correlationId: who.correlationId,
          },
          route: NARRATIVE_ROUTE,
          kind: "structured",
          task: NARRATIVE_TASK,
          output: NARRATIVE_OUTPUT,
          user: narrativeUserText(shown),
          maxOutputTokens: NARRATIVE_MAX_OUTPUT_TOKENS,
        });
      } catch {
        return { narrative: null, reason: "gateway_error" };
      }
      if (!out.ok) return { narrative: null, reason: `${out.status}:${out.reason}`.slice(0, 80) };
      const text = composeNarrative(out.data);
      const verdict = checkNarrative(text, shown);
      if (!verdict.ok) return { narrative: null, reason: `check:${verdict.reason}` };
      return { narrative: text };
    },
  };
}
