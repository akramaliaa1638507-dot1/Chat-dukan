import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 33-2A: plain text checks over the estimate check.
const g = readFileSync(new URL("./gateway.ts", import.meta.url), "utf8");
const sqlPorts = readFileSync(new URL("./sql-ports.ts", import.meta.url), "utf8");

describe("estimate check (phase 33-2A)", () => {
  it("runs after the prices and before every provider call, in the text call and in transcription", () => {
    const parts = g.split("callWithFallback(route");
    expect(parts).toHaveLength(3);
    expect(g.match(/estimateRefusal\(ctx,/g)).toHaveLength(2);
    expect(parts[0]!.lastIndexOf("estimateRefusal(ctx,")).toBeGreaterThan(
      parts[0]!.lastIndexOf("getPrice("),
    );
    expect(parts[1]!.lastIndexOf("estimateRefusal(ctx,")).toBeGreaterThan(
      parts[1]!.lastIndexOf("getPrice("),
    );
  });
  it("refuses as over_budget and fails closed when the limits cannot be read", () => {
    expect(g).toMatch(/catch \{ return "limits_unavailable"; \}/);
    expect(g).toMatch(/catch \{ return "estimate_failed"; \}/);
    expect(g.match(/return refuse\("over_budget", tooBig(Audio)?\)/g)).toHaveLength(2);
  });
  it("the limits SQL only reads", () => {
    const sql = /async limits\(ctx\)[\s\S]*?async getRoute/.exec(sqlPorts)?.[0] ?? "";
    expect(sql.length).toBeGreaterThan(200);
    expect(sql).not.toMatch(/\b(insert|update|delete|alter|drop)\b/i);
  });
  it("the recorded cost never comes from the estimate", () => {
    expect(g).not.toMatch(/costMicro\s*=\s*estimate/);
    expect(g).not.toMatch(/costMicro:\s*(tooBig|worst|estimate)/);
  });
});
