import { describe, expect, it, vi } from "vitest";
import { createAdminAiService } from "./ai-controls.js";

const user = "11111111-1111-4111-8111-111111111111";

describe("admin AI controls", () => {
  it("refuses a change without a reason before touching the database", async () => {
    const inUserTx = vi.fn();
    const service = createAdminAiService({ tx: { inUserTx } });
    await expect(service.setSwitch(user, { target: "everything", blocked: true, reason: " " })).rejects.toMatchObject({ status: 422 });
    expect(inUserTx).not.toHaveBeenCalled();
  });
  it("turns the database refusal into 403", async () => {
    const service = createAdminAiService({ tx: { inUserTx: () => Promise.reject(Object.assign(new Error("no"), { code: "CD070" })) } });
    await expect(service.switches(user)).rejects.toMatchObject({ status: 403 });
  });
});
