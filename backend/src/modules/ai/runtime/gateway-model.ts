import type { AiCallContext, AiGateway } from "../gateway/index.js";
import {
  AGENT_STEP_MAX_OUTPUT_TOKENS,
  AGENT_STEP_OUTPUT,
  AGENT_STEP_ROUTE,
  AGENT_STEP_TASK,
  parseToolInput,
} from "./agent-step.js";
import { cutText, renderAgentUser } from "./render.js";
import type { ToolOffer } from "./tool-offer.js";
import type { ModelPort, ModelResult } from "./types.js";
import type { RunRow } from "./run-store.js";

/**
 * Phase 33A-3b-2: the model port over the AI gateway (docs/05 section 7.1d). One `next()` is ONE `gateway.callPrompt` with the ACTIVE prompt of the
 * task `agent_step`, the route `agent_step` and the answer format `agent_step_v1`. Everything the gateway does stays in force: kill switch,
 * budget, call rate, estimate check, prompt versions, one repair attempt, one `ai_runs` row per call. The port can reach `callPrompt` and nothing
 * else of the gateway, and it never supplies system text.
 *
 *   history + tool offers -> `renderAgentUser` (one JSON line per message) -> gateway -> validated answer -> a `ModelTurn`
 *   `kind: final` -> `final` with the text; `kind: tool` -> `tools` with ONE call whose input is the parsed JSON object.
 *
 * A `tools` turn's `text` is a short record of what was asked (it becomes the assistant line of the next step), built from the VALIDATED answer.
 * The wall time of the loop is enforced here too: a call still running when the signal fires is given up (the gateway call itself is not cut;
 * its cost is in `ai_runs` but not in the run counters, a known gap of item 372).
 */
export const NOTE_MAX_CHARS = 500;

/** Gateway statuses that are a stop (a switch, a budget, a missing route or prompt); the rest are failures of the call itself. */
const FAILED_STATUSES: ReadonlySet<string> = new Set(["provider_failed", "bad_output"]);

export interface GatewayModelDeps {
  gateway: Pick<AiGateway, "callPrompt">;
  ctx: AiCallContext;
  offers: readonly ToolOffer[];
}

/** The gateway identity of one run: the run id is the correlation id of every step, and a `conversation:<uuid>` thread key feeds the per conversation rate limit. */
export function gatewayCtxFor(
  run: Pick<RunRow, "id" | "agentId" | "shopId" | "agentKind" | "threadKey">,
): AiCallContext {
  return {
    scope: "shop",
    agentKind: run.agentKind,
    agentId: run.agentId,
    shopId: run.shopId,
    correlationId: run.id,
    conversationId: conversationIdOf(run.threadKey),
  };
}

/** The conversation id of a thread key of the form `conversation:<uuid>`, else null. */
export function conversationIdOf(threadKey: string | null): string | null {
  const m = /^conversation:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(
    threadKey ?? "",
  );
  return m ? (m[1] as string) : null;
}

const ABORTED = Symbol("aborted");

function raceAbort<T>(p: Promise<T>, signal: AbortSignal): Promise<T | typeof ABORTED> {
  return new Promise((resolve, reject) => {
    const onAbort = () => resolve(ABORTED);
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(e);
      },
    );
  });
}

export function createGatewayModel(deps: GatewayModelDeps): ModelPort {
  return {
    async next({ history, signal }): Promise<ModelResult> {
      if (signal.aborted) return { ok: false, status: "stopped", reason: "max_wall_time" };
      const user = renderAgentUser({ offers: deps.offers, history });
      if (user === null) return { ok: false, status: "stopped", reason: "history_too_large" };

      let out;
      try {
        const settled = await raceAbort(
          deps.gateway.callPrompt({
            ctx: deps.ctx,
            route: AGENT_STEP_ROUTE,
            kind: "structured",
            task: AGENT_STEP_TASK,
            output: AGENT_STEP_OUTPUT,
            user,
            maxOutputTokens: AGENT_STEP_MAX_OUTPUT_TOKENS,
          }),
          signal,
        );
        if (settled === ABORTED) return { ok: false, status: "stopped", reason: "max_wall_time" };
        out = settled;
      } catch {
        return { ok: false, status: "failed", reason: "gateway_error" };
      }
      if (!out.ok)
        return {
          ok: false,
          status: FAILED_STATUSES.has(out.status) ? "failed" : "stopped",
          reason: `${out.status}:${out.reason}`.slice(0, 64),
        };

      const usage = {
        inputTokens: out.usage.input_tokens,
        outputTokens: out.usage.output_tokens,
        costMicros: out.costMicro,
      };
      const a = out.data;
      if (a.kind === "final")
        return { ok: true, turn: { kind: "final", text: a.text.trim(), usage } };

      // The validator already proved `tool` is a tool key and `input_json` is a JSON object; a second look keeps this safe if the format changes.
      const input = parseToolInput(a.input_json);
      if (input === undefined) return { ok: false, status: "failed", reason: "bad_tool_input" };
      const note = JSON.stringify({
        kind: "tool",
        text: cutText(a.text, NOTE_MAX_CHARS),
        tool: a.tool,
        input_json: cutText(a.input_json, NOTE_MAX_CHARS),
      });
      return {
        ok: true,
        turn: { kind: "tools", text: note, calls: [{ toolKey: a.tool, input }], usage },
      };
    },
  };
}
