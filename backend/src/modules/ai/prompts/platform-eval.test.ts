import { describe, expect, it } from "vitest";
import { evalTaskFor } from "./eval-sets.js";
import { runPlatformEval, type PlatformEvalDeps } from "./platform-eval.js";

const VERSION = "11111111-1111-4111-8111-111111111111";

function build(version: object | null, agent: string | null = "a") {
  const finished: unknown[][] = [];
  const calls: string[] = [];
  const tx = {
    inJobTx: (_s: string | null, fn: (q: unknown) => unknown) =>
      Promise.resolve(
        fn({
          query: (sql: string, params?: unknown[]) => {
            if (sql.includes("eval_next")) return Promise.resolve({ rows: [{ v: version }] });
            if (sql.includes("eval_start")) return Promise.resolve({ rows: [{ id: "run" }] });
            finished.push(params ?? []);
            return Promise.resolve({ rows: [] });
          },
        }),
      ),
  } as unknown as PlatformEvalDeps["tx"];
  const gateway = { call: () => (calls.push("call"), Promise.resolve({ ok: false, status: "over_budget", reason: "budget" })) } as unknown as PlatformEvalDeps["gateway"];
  const deps: PlatformEvalDeps = { tx, gateway, tasks: evalTaskFor, agentId: () => Promise.resolve(agent), aiDisabled: false };
  return { deps, finished, calls };
}
const version = (task: string) => ({ id: VERSION, task, content: "text", output_schema_key: evalTaskFor("customer_reply")?.set.output.key ?? "x" });

describe("platform prompt evaluation", () => {
  it("does nothing when nothing waits or AI is switched off", async () => {
    const t = build(null);
    expect(await runPlatformEval(t.deps)).toEqual({ evaluated: 0 });
    expect(await runPlatformEval({ ...t.deps, aiDisabled: true })).toEqual({ skipped: 1 });
  });
  it("records why it could not run, without a model call", async () => {
    const t = build(version("unknown_task"));
    expect(await runPlatformEval(t.deps)).toEqual({ evaluated: 0, refused: 1 });
    expect(t.finished[0]?.[1]).toEqual("error");
    expect(t.finished[0]?.[5]).toEqual("no_evaluation_set");
    expect(t.calls).toEqual([]);
  });
  it("ends the run as error at the first refusal and never as passed", async () => {
    const t = build(version("customer_reply"));
    await runPlatformEval(t.deps);
    expect(t.calls.length).toEqual(1);
    expect(t.finished[0]?.[1]).toEqual("error");
    expect(t.finished[0]?.[5]).toEqual("over_budget");
  });
});
