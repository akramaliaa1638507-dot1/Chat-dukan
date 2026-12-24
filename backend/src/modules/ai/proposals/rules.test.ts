import {
  NOT_PROPOSABLE_KEY_PREFIXES,
  NOT_PROPOSABLE_PERMISSIONS,
  PERMISSIONS,
} from "@chatdukan/shared";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ToolRegistry, ToolRegistryError, validateToolDefinition } from "../tools/registry.js";
import { fakeSensitiveTool, fakeTool } from "../tools/test-tool.js";
import {
  buildProposalSummary,
  proposableToolProblem,
  proposalInputShapeProblem,
  proposalInputValueProblem,
} from "./rules.js";

// Phase 33C-2: the pure proposal rules. No database.
const ID = "55555555-5555-4555-8555-555555555555";

describe("proposableToolProblem", () => {
  it("accepts an ordinary shop tool", () => {
    expect(
      proposableToolProblem({
        key: "shop.apply_discount",
        scope: "shop",
        requiredPermission: "orders.approve",
      }),
    ).toBeNull();
  });
  it("refuses a platform tool (platform proposals come with 53C)", () => {
    expect(
      proposableToolProblem({
        key: "platform.pause_shop_ai",
        scope: "platform",
        requiredPermission: "platform_ai.manage",
      }),
    ).toMatch(/53C/);
  });
  it("refuses every money and security key prefix", () => {
    for (const p of NOT_PROPOSABLE_KEY_PREFIXES)
      expect(
        proposableToolProblem({
          key: `${p}something`,
          scope: "shop",
          requiredPermission: "orders.approve",
        }),
      ).not.toBeNull();
  });
  it("refuses every permission that is money or security work", () => {
    for (const perm of NOT_PROPOSABLE_PERMISSIONS)
      expect(
        proposableToolProblem({ key: "shop.some_action", scope: "shop", requiredPermission: perm }),
      ).not.toBeNull();
  });
  it("every not-proposable permission is a real shop permission (a typo would silently allow it)", () => {
    for (const perm of NOT_PROPOSABLE_PERMISSIONS)
      expect(PERMISSIONS as readonly string[]).toContain(perm);
  });
  it("the permissions a proposal NEEDS stay allowed: catalog, inventory, orders, messages", () => {
    for (const perm of [
      "catalog.write",
      "inventory.adjust",
      "orders.create",
      "orders.approve",
      "orders.cancel",
      "messages.send",
    ]) {
      expect(NOT_PROPOSABLE_PERMISSIONS as readonly string[]).not.toContain(perm);
    }
  });
});

describe("proposalInputShapeProblem", () => {
  const ok = (shape: z.ZodRawShape) => proposalInputShapeProblem(z.object(shape).strict());
  it("accepts uuids, enums, numbers, booleans, nullable ids and bounded arrays of ids", () => {
    expect(
      ok({
        product_id: z.uuid(),
        mode: z.enum(["set", "raise"]),
        amount: z.number().int(),
        flag: z.boolean(),
        parent: z.uuid().nullable(),
        ids: z.array(z.uuid()).max(5),
        pct: z.number().optional(),
      }),
    ).toBeNull();
  });
  it("accepts z.string().uuid() as well as z.uuid()", () => {
    expect(ok({ id: z.string().uuid() })).toBeNull();
  });
  it("accepts a nested object of the same kinds", () => {
    expect(
      ok({ target: z.object({ id: z.uuid(), kind: z.enum(["product", "variant"]) }).strict() }),
    ).toBeNull();
  });
  it("refuses free text, even short, even with a max length", () => {
    expect(ok({ note: z.string() })).toMatch(/free text/);
    expect(ok({ note: z.string().max(5) })).toMatch(/free text/);
    expect(ok({ name: z.string().regex(/^[a-z]+$/) })).toMatch(/free text/);
  });
  it("refuses free text hidden in a nullable, an optional, an array or a nested object", () => {
    expect(ok({ note: z.string().nullable() })).toMatch(/free text/);
    expect(ok({ note: z.string().optional() })).toMatch(/free text/);
    expect(ok({ notes: z.array(z.string()).max(3) })).toMatch(/free text/);
    expect(ok({ target: z.object({ name: z.string() }).strict() })).toMatch(/free text/);
  });
  it("refuses an array without a small maxItems", () => {
    expect(ok({ ids: z.array(z.uuid()) })).toMatch(/maxItems/);
    expect(ok({ ids: z.array(z.uuid()).max(21) })).toMatch(/maxItems/);
  });
  it("refuses a value it cannot describe (fails closed)", () => {
    expect(ok({ any: z.any() })).not.toBeNull();
    expect(ok({ json: z.unknown() })).not.toBeNull();
  });
  it("refuses an object that accepts unknown fields, at the top and nested", () => {
    expect(proposalInputShapeProblem(z.object({ id: z.uuid() }).passthrough())).toMatch(/strict/);
    expect(proposalInputShapeProblem(z.object({ id: z.uuid() }))).toMatch(/strict/);
    expect(ok({ target: z.object({ id: z.uuid() }) })).toMatch(/strict/);
    expect(ok({ target: z.looseObject({ id: z.uuid() }) })).toMatch(/strict/);
  });
  it("refuses an enum with a value that could be a name", () => {
    expect(ok({ who: z.enum(["Ali Khan", "b"]) })).toMatch(/enum/);
  });
  it("refuses nesting deeper than four levels", () => {
    const deep = z
      .object({
        a: z
          .object({
            b: z
              .object({ c: z.object({ d: z.object({ e: z.uuid() }).strict() }).strict() })
              .strict(),
          })
          .strict(),
      })
      .strict();
    expect(proposalInputShapeProblem(deep)).toMatch(/deep/);
  });
});

describe("proposalInputValueProblem", () => {
  it("accepts ids, tokens, numbers, booleans and null", () => {
    expect(
      proposalInputValueProblem({
        product_id: ID,
        mode: "raise_price",
        percent: 10,
        flag: true,
        parent: null,
        ids: [ID],
      }),
    ).toBeNull();
  });
  it("refuses free text, a name with a space, a capital, a digit first or a long sentence", () => {
    for (const bad of [
      "Ali Khan",
      "Ali",
      "9 oranges",
      "send this to everyone now please",
      "a".repeat(41),
      "",
    ]) {
      expect(proposalInputValueProblem({ note: bad })).toMatch(/free text/);
    }
  });
  it("refuses a value that is not an object, an infinite number, a function or a deep structure", () => {
    expect(proposalInputValueProblem("x")).not.toBeNull();
    expect(proposalInputValueProblem([ID])).not.toBeNull();
    expect(proposalInputValueProblem(null)).not.toBeNull();
    expect(proposalInputValueProblem({ n: Infinity })).not.toBeNull();
    expect(proposalInputValueProblem({ f: () => 1 })).not.toBeNull();
    expect(proposalInputValueProblem({ a: { b: { c: { d: { e: 1 } } } } })).toMatch(/deep/);
  });
  it("refuses an array of more than 20 items", () => {
    expect(proposalInputValueProblem({ ids: Array.from({ length: 21 }, () => ID) })).toMatch(
      /too many/,
    );
    expect(proposalInputValueProblem({ ids: Array.from({ length: 20 }, () => ID) })).toBeNull();
  });
  it("refuses an input over 4096 bytes", () => {
    const many: Record<string, string> = {};
    for (let i = 0; i < 120; i++) many[`field_${String(i).padStart(3, "0")}`] = ID;
    expect(proposalInputValueProblem(many)).toMatch(/4096/);
  });
});

describe("buildProposalSummary", () => {
  const tool = (summarize?: (i: unknown) => string) => ({ summarize });
  it("returns the line the tool wrote, on one line", () => {
    expect(
      buildProposalSummary(
        tool(() => "Give 10 percent\noff   this product"),
        {},
      ),
    ).toBe("Give 10 percent off this product");
  });
  it("gets the validated input and nothing else", () => {
    expect(
      buildProposalSummary(
        tool((i) => `percent ${(i as { percent: number }).percent}`),
        { percent: 7 },
      ),
    ).toBe("percent 7");
  });
  it("gives null for no function, a throw, a non-string, an empty line or a line over 500 characters", () => {
    expect(buildProposalSummary(tool(), {})).toBeNull();
    expect(
      buildProposalSummary(
        tool(() => {
          throw new Error("boom");
        }),
        {},
      ),
    ).toBeNull();
    expect(
      buildProposalSummary(
        tool(() => 5 as never),
        {},
      ),
    ).toBeNull();
    expect(
      buildProposalSummary(
        tool(() => "   \n "),
        {},
      ),
    ).toBeNull();
    expect(
      buildProposalSummary(
        tool(() => "x".repeat(501)),
        {},
      ),
    ).toBeNull();
    expect(
      buildProposalSummary(
        tool(() => "x".repeat(500)),
        {},
      ),
    ).toHaveLength(500);
  });
});

describe("registry: a sensitive tool", () => {
  it("is accepted with a summarize function and an id and number input", () => {
    expect(() => new ToolRegistry().register(fakeSensitiveTool())).not.toThrow();
  });
  it("needs a summarize function", () => {
    expect(() => validateToolDefinition(fakeSensitiveTool({ summarize: undefined }))).toThrow(
      ToolRegistryError,
    );
  });
  it("only a sensitive tool may have one", () => {
    expect(() => validateToolDefinition(fakeTool({ summarize: () => "x" }))).toThrow(
      /only a sensitive tool/,
    );
  });
  it("is refused when its input can hold free text", () => {
    const text = z.object({ product_id: z.uuid(), note: z.string().max(100) }).strict();
    expect(() => validateToolDefinition(fakeSensitiveTool({ inputSchema: text }))).toThrow(
      /ids, enum values and numbers only/,
    );
  });
  it("is refused when it is money, refund or security work, by key or by permission", () => {
    expect(() => validateToolDefinition(fakeSensitiveTool({ key: "refund.request_bulk" }))).toThrow(
      ToolRegistryError,
    );
    expect(() => validateToolDefinition(fakeSensitiveTool({ key: "payment.flag_review" }))).toThrow(
      ToolRegistryError,
    );
    expect(() =>
      validateToolDefinition(fakeSensitiveTool({ requiredPermission: "refunds.approve" })),
    ).toThrow(/never proposable/);
    expect(() =>
      validateToolDefinition(fakeSensitiveTool({ requiredPermission: "ai.approve" })),
    ).toThrow(/never proposable/);
  });
  it("is refused in the platform scope", () => {
    expect(() =>
      validateToolDefinition(
        fakeSensitiveTool({
          key: "platform.pause_ai",
          scope: "platform",
          requiredPermission: "platform_ai.manage",
        }),
      ),
    ).toThrow(/53C/);
  });
  it("a read, draft or bounded_write tool still needs no summarize and no id-only input", () => {
    const free = z.object({ text: z.string() }).strict();
    expect(() =>
      validateToolDefinition(
        fakeTool({
          key: "shop.draft_reply",
          riskClass: "draft",
          idempotency: "run_and_call_index",
          inputSchema: free,
        }),
      ),
    ).not.toThrow();
  });
});
