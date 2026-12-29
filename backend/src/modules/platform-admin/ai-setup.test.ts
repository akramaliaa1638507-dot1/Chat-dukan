import { describe, expect, it } from "vitest";
import { createAdminAiSetupService } from "./ai-setup.js";

const ID = "11111111-1111-4111-8111-111111111111";

function build(fail?: string) {
  const asked: unknown[][] = [];
  const tx = {
    inUserTx: (_u: string, fn: (q: unknown) => unknown) =>
      Promise.resolve(
        fn({
          query: (_sql: string, params: unknown[]) => {
            if (fail) return Promise.reject(Object.assign(new Error("db"), { code: fail }));
            asked.push(params);
            return Promise.resolve({ rows: [{ v: ID }] });
          },
        }),
      ),
  };
  return { service: createAdminAiSetupService({ tx: tx as never }), asked };
}

describe("admin AI set-up", () => {
  it("takes the answer format from the code, not from the request", async () => {
    const t = build();
    expect(await t.service.createPrompt("u", { task: "customer_reply", agent_kind: "customer_chat", content: "c", reason: "r" })).toEqual({ id: ID, status: "draft" });
    expect(t.asked[0]?.[3]).not.toEqual(undefined);
    await expect(t.service.createPrompt("u", { task: "nothing", agent_kind: "customer_chat", content: "c", reason: "r" })).rejects.toThrow("no evaluation set");
  });
  it("refuses a change without a reason and a text outside edit", async () => {
    const t = build();
    await expect(t.service.changePrompt("u", ID, { action: "submit" })).rejects.toThrow("Validation failed");
    await expect(t.service.changePrompt("u", ID, { action: "approve", content: "x", reason: "r" })).rejects.toThrow("Validation failed");
    expect(t.asked).toEqual([]);
  });
  it("switches the platform agent only with a reason", async () => {
    const t = build();
    await expect(t.service.setAgent("u", { active: true })).rejects.toThrow("Validation failed");
    await t.service.setAgent("u", { active: true, reason: "start" });
    expect(t.asked).toEqual([[true, "start"]]);
  });
  it("says why an approval was refused", async () => {
    await expect(build("CD035").service.changePrompt("u", ID, { action: "approve", reason: "r" })).rejects.toThrow("no passed evaluation");
  });
});
