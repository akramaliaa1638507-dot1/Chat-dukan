import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 33A-3b-2: plain text checks over the model port, the renderer and the wiring.
const strip = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (name: string): string =>
  strip(readFileSync(new URL(`./${name}`, import.meta.url), "utf8"));
const model = read("gateway-model.ts");
const render = read("render.ts");
const offer = read("tool-offer.ts");
const grants = read("grants-read.ts");
const step = read("agent-step.ts");
const pg = read("pg.ts");
const worker = readFileSync(new URL("../../../worker.ts", import.meta.url), "utf8");
const evalSets = readFileSync(new URL("../prompts/eval-sets.ts", import.meta.url), "utf8");
const importsOf = (src: string): string[] =>
  [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1] as string);

describe("model port (phase 33A-3b-2)", () => {
  it("reaches the gateway only through callPrompt, so the active prompt is the only system text", () => {
    expect(model).toContain('Pick<AiGateway, "callPrompt">');
    expect(model).toMatch(/gateway\.callPrompt\(/);
    expect(model).not.toMatch(/gateway\.call\(|\.transcribe\(|\bsystem\s*:/);
    expect(render).not.toMatch(/\bsystem\s*:/);
  });
  it("has no way to the network, the environment, the database, a job queue or a clock of its own", () => {
    for (const src of [model, render, offer, step])
      expect(src).not.toMatch(
        /\bfetch\(|process\.env|node:fs|\.query\(|child_process|\beval\(|Date\.now|new Date\(|pg-boss|enqueue|insert into/,
      );
  });
  it("imports only the gateway types, the answer format, the renderer, the registry type and its neighbours", () => {
    expect(importsOf(model).sort()).toEqual([
      "../gateway/index.js",
      "./agent-step.js",
      "./render.js",
      "./run-store.js",
      "./tool-offer.js",
      "./types.js",
    ]);
    expect(importsOf(render).sort()).toEqual(["./tool-offer.js", "./types.js"]);
    expect(importsOf(offer).sort()).toEqual(["../tools/registry.js", "@chatdukan/shared", "zod"]);
  });
  it("the port cannot run a tool: it never imports the executor or the registry", () => {
    expect(model).not.toMatch(/tools\/executor|tools\/registry|runAgentLoop|executor\.call/);
  });
  it("every message reaches the model as a JSON string line, never as raw text", () => {
    expect(render).toContain("JSON.stringify(v)");
    expect(render).toMatch(/\\u2028/);
    expect(render).not.toMatch(/\$\{m\.text\}|\+ m\.text/);
  });
  it("a tool is offered only when granted, registered, executable, described and, if sensitive, summarized", () => {
    for (const w of [
      "def.scope !== scope",
      "!def.execute",
      'def.riskClass === "sensitive" && !def.summarize',
      "!def.description",
      "registry.get(key)",
    ])
      expect(offer).toContain(w);
  });
});

describe("wiring (phase 33A-3b-2)", () => {
  it("the grants read is one select on ai_tool_grants and nothing else", () => {
    const tables = [...grants.matchAll(/(?:from|into|update|join) public\.([a-z_]+)/g)].map(
      (m) => m[1],
    );
    expect([...new Set(tables)]).toEqual(["ai_tool_grants"]);
    expect(grants).not.toMatch(/\binsert\b|\bdelete\b|\bupdate\b/i);
  });
  it("pg.ts builds the model from the gateway, the run's grants and the real registry", () => {
    expect(pg).toContain("createGatewayModel({ gateway, ctx: gatewayCtxFor(run)");
    expect(pg).toContain('buildToolOffers(deps.registry ?? toolRegistry, granted, "shop")');
    expect(pg).toContain("loadGrantedToolKeys(q, run.agentId)");
  });
  it("the worker gives the handler the gateway and no model or prompt of its own", () => {
    const reg = worker.split("\n").find((l) => l.includes("pgAgentRunHandler(")) ?? "";
    expect(reg).toContain("gateway: aiGateway");
    expect(reg).not.toMatch(/\bmodel:|\bprepare:/);
    expect(worker.indexOf("const aiGateway")).toBeLessThan(worker.indexOf("pgAgentRunHandler("));
  });
  it("the evaluation set of the task is registered, so a prompt of agent_step can be judged", () => {
    expect(evalSets).toContain("[AGENT_STEP_TASK]");
    expect(evalSets).toContain("AGENT_STEP_EVAL_SET");
  });
});
