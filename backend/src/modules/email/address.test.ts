import { describe, expect, it, vi } from "vitest";
import { createEmailAddressService } from "./address.js";

const shop = { id: "11111111-1111-4111-8111-111111111111" };
const user = "22222222-2222-4222-8222-222222222222";
const setup = (fail?: { code: string }) => {
  const query = vi.fn(async (sql: string) => {
    if (fail && sql.startsWith("insert into public.email_addresses")) throw fail;
    return { rows: [{ local_part: "ali" }] };
  });
  const tx = { inShopTx: (_u: string, _s: string, fn: (q: never) => Promise<unknown>) => fn({ query } as never) };
  return { query, service: createEmailAddressService({ tx: tx as never, domain: "mail.example.com" }) };
};

describe("email address", () => {
  it("creates it and writes an audit row", async () => {
    const { query, service } = setup();
    expect(await service.create(user, shop, "ali")).toEqual({ available: true, address: "ali@mail.example.com" });
    expect(query.mock.calls.some(([sql]) => sql.includes("public.audit_logs"))).toBe(true);
  });
  it("answers 409 for a taken name", async () => {
    await expect(setup({ code: "23505" }).service.create(user, shop, "ali")).rejects.toMatchObject({ status: 409 });
  });
});
