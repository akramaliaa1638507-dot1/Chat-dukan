import { describe, expect, it, vi } from "vitest";
import { createSupportAccessService } from "./service.js";

const user = "11111111-1111-4111-8111-111111111111";
const shop_id = "22222222-2222-4222-8222-222222222222";
const unused = () => Promise.reject(new Error("not used"));

describe("support access", () => {
  it("needs a reason before touching the database", async () => {
    const inUserTx = vi.fn();
    await expect(createSupportAccessService({ tx: { inUserTx, inShopTx: unused } }).view(user, { shop_id, reason: " " })).rejects.toMatchObject({ status: 422 });
    expect(inUserTx).not.toHaveBeenCalled();
  });
  it("answers 409 without a grant", async () => {
    const service = createSupportAccessService({ tx: { inUserTx: () => Promise.reject(Object.assign(new Error("no"), { code: "CD077" })), inShopTx: unused } });
    await expect(service.view(user, { shop_id, reason: "x" })).rejects.toMatchObject({ status: 409 });
  });
});
