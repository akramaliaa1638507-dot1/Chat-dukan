import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ToolRegistryError, toolRegistry, validateToolDefinition } from "../tools/registry.js";
import { fakeTool } from "../tools/test-tool.js";

// Phase 33A-3c-2: plain text checks that no hand-off exists yet and that the rules for the first one are in place.
const strip = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (rel: string): string => strip(readFileSync(new URL(rel, import.meta.url), "utf8"));
const delegation = read("./delegation.ts");

describe("hand-off and circular delegation guards (phase 33A-3c-2)", () => {
  it("the rules are pure: no database, no clock, no network, no environment, no model", () => {
    expect(delegation).not.toMatch(
      /\bfetch\(|process\.env|node:fs|\.query\(|Date\.now|gateway|pool\.js|enqueue/,
    );
    expect(delegation).toContain("MAX_DELEGATION_DEPTH");
  });
  it("nothing in the loop, the handler, the executor or the tools uses them or starts another agent: there is no hand-off yet", () => {
    for (const f of [
      "./loop.ts",
      "./handler.ts",
      "./gateway-model.ts",
      "./customer-finish.ts",
      "./customer-prepare.ts",
      "../tools/executor.ts",
      "../tools/store.ts",
    ]) {
      expect(read(f)).not.toMatch(/delegation|checkHandoff|startAgentRun|enqueueAgentRun/);
    }
  });
  it("a tool that starts or hands over to another agent cannot be registered", () => {
    for (const key of [
      "agent.handoff",
      "agent.start",
      "shop.delegate_order",
      "shop.spawn_helper",
      "shop.hand_off_chat",
      "shop.handoff",
    ]) {
      expect(() => validateToolDefinition(fakeTool({ key }))).toThrow(ToolRegistryError);
    }
    expect(() => validateToolDefinition(fakeTool())).not.toThrow();
  });
  it("the real registry has no such tool", () => {
    for (const t of toolRegistry.list())
      expect(t.key).not.toMatch(/^agent\.|handoff|hand_off|delegate|spawn/);
  });
});
