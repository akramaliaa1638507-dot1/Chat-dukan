import { describe, expect, it } from "vitest";
import {
  createPromptRequestSchema,
  retirePromptRequestSchema,
  updatePromptRequestSchema,
} from "./prompts.js";

describe("prompt request schemas", () => {
  const ok = {
    task: "customer_reply",
    agent_kind: "customer_chat",
    content: "Be polite.",
    output_schema_key: "reply_v1",
  };
  it("accepts a good draft and refuses extra fields (no shop id, no status, no user id)", () => {
    expect(createPromptRequestSchema.safeParse(ok).success).toBe(true);
    for (const extra of [
      { shop_id: "x" },
      { status: "active" },
      { approved_by: "x" },
      { version: 3 },
    ]) {
      expect(createPromptRequestSchema.safeParse({ ...ok, ...extra }).success).toBe(false);
    }
  });
  it("refuses the company assistant kind, a bad task or key, empty and over long text", () => {
    expect(
      createPromptRequestSchema.safeParse({ ...ok, agent_kind: "company_assistant" }).success,
    ).toBe(false);
    expect(createPromptRequestSchema.safeParse({ ...ok, task: "Bad Task" }).success).toBe(false);
    expect(
      createPromptRequestSchema.safeParse({ ...ok, output_schema_key: "Bad-Key" }).success,
    ).toBe(false);
    expect(createPromptRequestSchema.safeParse({ ...ok, content: "" }).success).toBe(false);
    expect(createPromptRequestSchema.safeParse({ ...ok, content: "x".repeat(20001) }).success).toBe(
      false,
    );
  });
  it("an update needs content or a key, and nothing else", () => {
    expect(updatePromptRequestSchema.safeParse({}).success).toBe(false);
    expect(updatePromptRequestSchema.safeParse({ content: "new" }).success).toBe(true);
    expect(updatePromptRequestSchema.safeParse({ content: "new", status: "active" }).success).toBe(
      false,
    );
  });
  it("retiring needs a reason", () => {
    expect(retirePromptRequestSchema.safeParse({ reason: "  " }).success).toBe(false);
    expect(retirePromptRequestSchema.safeParse({ reason: "too many complaints" }).success).toBe(
      true,
    );
  });
});
