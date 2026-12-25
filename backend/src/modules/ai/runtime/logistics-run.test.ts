import { describe, expect, it } from "vitest";
import { createLogisticsPrepare } from "./logistics-run.js";

const id = "69000000-0000-4000-8000-000000000001";
const run = { agentKind: "logistics_exception", triggerType: "manual", threadKey: `logistics:${id}`, principalUserId: id, shopId: id };
const ctx = { inTx: async (f: (q: unknown) => unknown) => f({}) };
const prepare = (permissions: string[] | null) => createLogisticsPrepare({ permissions: async () => permissions })(ctx as never, run as never);

describe("logistics prepare", () => {
  it("gives a human principal to a person who may assign deliveries", async () => {
    expect((await prepare(["ai.use", "delivery.assign"]))?.principal.kind).toBe("human");
  });
  it("blocks a person who lost the permission or left", async () => {
    expect(await prepare(["ai.use"])).toBeNull();
    expect(await prepare(null)).toBeNull();
  });
});
