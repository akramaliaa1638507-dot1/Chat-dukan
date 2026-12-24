import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ToolRegistry, ToolRegistryError, validateToolDefinition } from "../tools/registry.js";
import type { ToolDefinition } from "../tools/registry.js";
import { fakeSensitiveTool, fakeTool } from "../tools/test-tool.js";
import { MAX_OFFERED_TOOLS, MAX_SCHEMA_CHARS, buildToolOffers } from "./tool-offer.js";

// Phase 33A-3b-2: which tools the model is told about.
const exec = async () => ({ total: 1 });
const good = (over: Partial<ToolDefinition> = {}) =>
  fakeTool({ description: "Total sales of the shop.", execute: exec, ...over });
const reg = (...tools: ToolDefinition[]) => {
  const r = new ToolRegistry();
  for (const t of tools) r.register(t);
  return r;
};

describe("registry: the description", () => {
  it("is optional, and when given it is one line of 1 to 300 characters", () => {
    expect(() => validateToolDefinition(fakeTool())).not.toThrow();
    expect(() => validateToolDefinition(fakeTool({ description: "Total sales." }))).not.toThrow();
    for (const d of ["", "   ", "a\nb", "a\rb", "x".repeat(301)])
      expect(() => validateToolDefinition(fakeTool({ description: d }))).toThrow(ToolRegistryError);
  });
});

describe("buildToolOffers", () => {
  it("offers a granted, registered tool with a description and an execute function", () => {
    const o = buildToolOffers(reg(good()), ["shop.sales_summary"], "shop");
    expect(o).toHaveLength(1);
    expect(o[0]).toMatchObject({
      key: "shop.sales_summary",
      description: "Total sales of the shop.",
    });
    const schema = o[0]?.inputSchema as Record<string, unknown>;
    expect(schema["type"]).toBe("object");
    expect(schema["additionalProperties"]).toBe(false);
    expect(Object.keys(schema)).not.toContain("$schema");
  });
  it("leaves out what could not run or could not be explained", () => {
    const r = reg(
      good({ key: "shop.a_ok" }),
      good({ key: "shop.b_no_execute", execute: undefined }),
      good({ key: "shop.c_no_description", description: undefined }),
      good({
        key: "platform.e_platform",
        scope: "platform",
        requiredPermission: "platform_ai.use",
      }),
    );
    const granted = [
      "shop.a_ok",
      "shop.b_no_execute",
      "shop.c_no_description",
      "platform.e_platform",
      "shop.f_not_registered",
    ];
    expect(buildToolOffers(r, granted, "shop").map((x) => x.key)).toEqual(["shop.a_ok"]);
    expect(buildToolOffers(r, granted, "platform").map((x) => x.key)).toEqual([
      "platform.e_platform",
    ]);
  });
  it("offers a sensitive tool only when it has a summarize function (33C-2)", () => {
    const withSummary = fakeSensitiveTool({
      key: "shop.d_discount",
      description: "Gives a discount once a person approves.",
      execute: exec,
    });
    const without: ToolDefinition = {
      ...withSummary,
      key: "shop.e_no_summary",
      summarize: undefined,
    };
    expect(() => reg(withSummary)).not.toThrow();
    expect(() => reg(without)).toThrow(ToolRegistryError);
    // The offer list asks only `get`, so a stub can hold the definition the registry itself would refuse: fail closed in both places.
    const stub = {
      get: (k: string) => ({ [withSummary.key]: withSummary, [without.key]: without })[k],
    };
    expect(buildToolOffers(stub, [withSummary.key, without.key], "shop").map((x) => x.key)).toEqual(
      ["shop.d_discount"],
    );
  });
  it("offers nothing that is not granted", () => {
    expect(buildToolOffers(reg(good()), [], "shop")).toEqual([]);
    expect(buildToolOffers(reg(good()), ["shop.other"], "shop")).toEqual([]);
  });
  it("leaves out a tool whose input schema is too big to show", () => {
    const shape: Record<string, z.ZodType> = {};
    for (let i = 0; i < 80; i++)
      shape[`field_number_${i}`] = z
        .string()
        .describe("a long description of the field ".repeat(2));
    const big = good({ key: "shop.big_input", inputSchema: z.object(shape).strict() });
    expect(JSON.stringify(z.toJSONSchema(big.inputSchema)).length).toBeGreaterThan(
      MAX_SCHEMA_CHARS,
    );
    expect(buildToolOffers(reg(big), ["shop.big_input"], "shop")).toEqual([]);
  });
  it("sorts by key, drops repeats and stops at the cap", () => {
    const keys = Array.from(
      { length: MAX_OFFERED_TOOLS + 4 },
      (_, i) => `shop.tool_${String.fromCharCode(97 + i)}`,
    );
    const r = reg(...keys.map((key) => good({ key })));
    const o = buildToolOffers(r, [...keys].reverse().concat(keys[0] as string), "shop");
    expect(o.map((x) => x.key)).toEqual(keys.slice(0, MAX_OFFERED_TOOLS));
  });
});
