import { describe, expect, it } from "vitest";
import { createLogisticsExceptionTools, logisticsFailure, registerLogisticsExceptionTools } from "./logistics-exceptions.js";
import { ToolRegistry } from "./registry.js";

const id = "69000000-0000-4000-8000-000000000001";

describe("logistics exception tools", () => {
  it("registers a read and a draft tool", () => {
    const r = new ToolRegistry();
    registerLogisticsExceptionTools(r);
    expect(r.list().map((t) => t.riskClass)).toEqual(["read", "draft"]);
  });
  it("accepts no free text", () => {
    const advise = createLogisticsExceptionTools()[1]!;
    expect(advise.inputSchema.safeParse({ exception_id: id, action: "wait", note: "x" }).success).toBe(false);
    expect(advise.inputSchema.safeParse({ exception_id: id, action: "ask_customer_address", ask_for: ["cnic"] }).success).toBe(false);
  });
  it("refuses an address question with nothing to ask before the database", async () => {
    const advise = createLogisticsExceptionTools()[1]!;
    await expect(advise.execute!({} as never, { exception_id: id, action: "ask_customer_address" })).rejects.toThrow();
  });
  it("leaves unknown database errors alone", () => {
    const err = new Error("boom");
    expect(logisticsFailure(err)).toBe(err);
  });
});
