import type { AgentKind } from "@chatdukan/shared";
import type { AiGateway } from "../gateway/gateway.js";
import type { EvalTask } from "../prompts/eval-sets.js";
import type { AskFn } from "../prompts/evaluation.js";
import { shadowReplay } from "./replay.js";
import type { ReplayReport } from "./replay.js";

/**
 * The shadow replay service (phase 29B). It is code only: NO route, NO job, NO table. A caller in code (a script run by the owner, a later
 * phase) gives the task, the two texts and, for another model, the name of another route (a row of `ai_routes`; the model names live in
 * data). Every question goes through the gateway as a structured call, so the kill switch, the budget, the route and the `ai_runs` row apply
 * as for any call; the correlation id says `shadow_replay`. The candidate text is read by the caller (for example from a draft version) and
 * handed over as plain text; this service never reads or writes a prompt version, so a replay can never change what is live.
 */
export interface ShadowRequest {
  task: string;
  shopId: string;
  agentKind: AgentKind;
  agentId: string;
  baselineText: string;
  candidateText: string;
  /** Another route for the candidate (another model); default: the route of the task. */
  candidateRoute?: string;
}

export type ShadowError = { ok: false; reason: "no_evaluation_set" | "bad_route" };
export type ShadowOutcome = { ok: true; report: ReplayReport } | ShadowError;

const ROUTE = /^[a-z][a-z0-9_]{0,63}$/;

export function createShadowReplayService(deps: {
  gateway: AiGateway;
  tasks: (task: string) => EvalTask | undefined;
}) {
  return {
    async run(req: ShadowRequest): Promise<ShadowOutcome> {
      const task = deps.tasks(req.task);
      if (!task) return { ok: false, reason: "no_evaluation_set" };
      const candidateRoute = req.candidateRoute ?? task.route;
      if (!ROUTE.test(candidateRoute)) return { ok: false, reason: "bad_route" };
      const out = task.set.output;
      const askOn =
        (route: string, side: "baseline" | "candidate"): AskFn =>
        async ({ system, user }) => {
          const r = await deps.gateway.call({
            ctx: {
              scope: "shop",
              agentKind: req.agentKind,
              agentId: req.agentId,
              shopId: req.shopId,
              correlationId: `shadow_replay:${req.task}:${side}`,
            },
            route,
            kind: "structured",
            system,
            user,
            schema: out.jsonSchema,
            schemaName: out.schemaName,
            maxOutputTokens: task.maxOutputTokens,
            validator: out.validator,
          });
          if (r.ok) return { ok: true, data: r.data };
          return r.status === "bad_output"
            ? { ok: false, stop: false, reason: r.reason }
            : { ok: false, stop: true, reason: r.status };
        };
      const report = await shadowReplay(
        {
          askBaseline: askOn(task.route, "baseline"),
          askCandidate: askOn(candidateRoute, "candidate"),
        },
        { baseline: req.baselineText, candidate: req.candidateText },
        task.set,
      );
      return { ok: true, report };
    },
  };
}
