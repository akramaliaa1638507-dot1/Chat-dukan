import { describe, expect, it } from "vitest";
import { createAdminAiService } from "./ai-controls.js";

function build() {
  const asked: unknown[] = [];
  const tx = {
    inUserTx: (_user: string, fn: (q: unknown) => unknown) =>
      Promise.resolve(fn({ query: (_sql: string, params: unknown[]) => (asked.push(params), Promise.resolve({ rows: [{ v: { days: params[0] } }] })) })),
  };
  return { service: createAdminAiService({ tx: tx as never }), asked };
}

describe("admin AI usage", () => {
  it("asks for 7 days unless told otherwise", async () => {
    const t = build();
    await t.service.usage("u", {});
    await t.service.usage("u", { days: "30" });
    expect(t.asked).toEqual([[7], [30]]);
  });
  it("refuses another window", async () => {
    await expect(build().service.usage("u", { days: "2" })).rejects.toThrow("Validation failed");
  });
});
