import { describe, expect, it, vi } from "vitest";
import { createAdminJobsService } from "./jobs.js";

const user = "11111111-1111-4111-8111-111111111111";
const body = { source: "outbox", id: "22222222-2222-4222-8222-222222222222", reason: "x" };

describe("admin dead jobs", () => {
  it("needs a reason before touching the database", async () => {
    const inUserTx = vi.fn();
    await expect(createAdminJobsService({ tx: { inUserTx } }).retry(user, { ...body, reason: " " })).rejects.toMatchObject({ status: 422 });
    expect(inUserTx).not.toHaveBeenCalled();
  });
  it("refuses a stopped shop with 409", async () => {
    const service = createAdminJobsService({ tx: { inUserTx: () => Promise.reject(Object.assign(new Error("no"), { code: "CD075" })) } });
    await expect(service.retry(user, body)).rejects.toMatchObject({ status: 409 });
  });
});
