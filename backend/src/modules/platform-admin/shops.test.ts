import { describe, expect, it, vi } from "vitest";
import { createAdminShopsService } from "./shops.js";

const user = "11111111-1111-4111-8111-111111111111";
const shop = "22222222-2222-4222-8222-222222222222";

describe("admin shop suspension", () => {
  it("needs a reason before touching the database", async () => {
    const inUserTx = vi.fn();
    const service = createAdminShopsService({ tx: { inUserTx } });
    await expect(service.setSuspended(user, { shop_id: shop, suspended: true, reason: " " })).rejects.toMatchObject({ status: 422 });
    expect(inUserTx).not.toHaveBeenCalled();
  });
  it("says so when the shop is closed", async () => {
    const service = createAdminShopsService({ tx: { inUserTx: () => Promise.reject(Object.assign(new Error("no"), { code: "CD074" })) } });
    await expect(service.setSuspended(user, { shop_id: shop, suspended: true, reason: "x" })).rejects.toMatchObject({ status: 409 });
  });
});
