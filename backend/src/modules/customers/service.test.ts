import { beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "../../problem.js";
import { FakeChat } from "../../test-support/fake-chat.js";
import { FakePrivacyEnv } from "../../test-support/fake-privacy.js";
import { createCustomersService } from "./service.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER = "11111111-1111-4111-8111-111111111111";
const shop = { id: SHOP, country: "PK" };

let env: FakePrivacyEnv;
let chat: FakeChat;
let svc: ReturnType<typeof createCustomersService>;

const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof HttpError ? e.code : String(e);
  }
};

beforeEach(() => {
  env = new FakePrivacyEnv();
  chat = new FakeChat(env);
  svc = createCustomersService({ tx: env.tx, repo: chat.customersRepo });
});

describe("create", () => {
  it("normalizes the phone number with the country of the shop and records who made it", async () => {
    const c = await svc.create(USER, shop, { display_name: "Ayesha", phone: "0300 1234567" });
    expect(c.phone_e164).toBe("+923001234567");
    expect(c.source).toBe("merchant");
    expect(c.anonymized).toBe(false);
    expect(env.audits.map((a) => a.action)).toEqual(["customer.create"]);
  });

  it("refuses a number that is not valid for the country (422) and a number another customer has (409)", async () => {
    expect(await code(svc.create(USER, shop, { phone: "12345" }))).toBe("invalid_phone");
    await svc.create(USER, shop, { phone: "03001234567" });
    expect(await code(svc.create(USER, shop, { phone: "+92 300 1234567" }))).toBe("phone_in_use");
  });

  it("the same number in another shop is a different customer", async () => {
    await svc.create(USER, shop, { phone: "03001234567" });
    expect(
      await code(svc.create(USER, { id: OTHER, country: "PK" }, { phone: "03001234567" })),
    ).toBe("ok");
  });

  it("the audit row names the fields, never their values", async () => {
    await svc.create(USER, shop, {
      display_name: "Ayesha Khan",
      phone: "03001234567",
      email: "ayesha@example.com",
    });
    const text = JSON.stringify(env.audits);
    for (const secret of ["Ayesha", "3001234567", "ayesha@example.com"])
      expect(text).not.toContain(secret);
    expect(text).toContain("display_name");
  });
});

describe("read", () => {
  it("lists and searches only this shop's customers", async () => {
    chat.seedCustomer(SHOP, "00000000-0000-4000-8000-0000000000a1", { display_name: "Ayesha" });
    chat.seedCustomer(SHOP, "00000000-0000-4000-8000-0000000000a2", { display_name: "Bilal" });
    chat.seedCustomer(OTHER, "00000000-0000-4000-8000-0000000000a3", {
      display_name: "Ayesha elsewhere",
    });
    const all = await svc.list(USER, shop, { limit: 50, offset: 0 });
    expect(all.total).toBe(2);
    const found = await svc.list(USER, shop, { q: "ayesha", limit: 50, offset: 0 });
    expect(found.customers.map((c) => c.display_name)).toEqual(["Ayesha"]);
  });

  it("a customer of another shop is a 404, never a 403", async () => {
    chat.seedCustomer(OTHER, "00000000-0000-4000-8000-0000000000a3", { display_name: "Elsewhere" });
    expect(await code(svc.get(USER, shop, "00000000-0000-4000-8000-0000000000a3"))).toBe(
      "customer_not_found",
    );
  });
});

describe("update", () => {
  it("changes fields, can clear one, and refuses to leave the customer with nothing to reach", async () => {
    const c = await svc.create(USER, shop, { display_name: "Ayesha", email: "a@example.com" });
    const renamed = await svc.update(USER, shop, c.id, { display_name: "Ayesha K" });
    expect(renamed.display_name).toBe("Ayesha K");
    const cleared = await svc.update(USER, shop, c.id, { email: null });
    expect(cleared.email).toBeNull();
    expect(await code(svc.update(USER, shop, c.id, { display_name: null }))).toBe(
      "customer_needs_contact",
    );
  });

  it("an anonymized customer cannot be changed and cannot get personal data back", async () => {
    const c = await svc.create(USER, shop, { display_name: "Ayesha" });
    const row = chat.store.customers.find((x) => x.id === c.id)!;
    row.display_name = null;
    row.anonymized_at = "2026-11-13T10:00:00.000Z";
    expect(await code(svc.update(USER, shop, c.id, { display_name: "Back again" }))).toBe(
      "customer_anonymized",
    );
    expect(
      await code(
        svc.addAddress(USER, shop, c.id, { country_code: "PK", city: "Lahore", line1: "House 1" }),
      ),
    ).toBe("customer_anonymized");
  });
});

describe("addresses", () => {
  const addr = { country_code: "PK" as const, city: "Lahore", line1: "House 1, Street 2" };

  it("the first address is the default, a later default replaces it", async () => {
    const c = await svc.create(USER, shop, { display_name: "Ayesha" });
    const first = await svc.addAddress(USER, shop, c.id, addr);
    expect(first.is_default).toBe(true);
    const second = await svc.addAddress(USER, shop, c.id, { ...addr, city: "Karachi" });
    expect(second.is_default).toBe(false);
    const switched = await svc.addAddress(USER, shop, c.id, {
      ...addr,
      city: "Multan",
      is_default: true,
    });
    expect(switched.is_default).toBe(true);
    const detail = await svc.get(USER, shop, c.id);
    expect(detail.addresses.filter((a) => a.is_default).map((a) => a.city)).toEqual(["Multan"]);
  });

  it("making another address the default turns the old default off", async () => {
    const c = await svc.create(USER, shop, { display_name: "Ayesha" });
    const a = await svc.addAddress(USER, shop, c.id, addr);
    const b = await svc.addAddress(USER, shop, c.id, { ...addr, city: "Karachi" });
    await svc.updateAddress(USER, shop, c.id, b.id, { is_default: true });
    const detail = await svc.get(USER, shop, c.id);
    expect(detail.addresses.find((x) => x.id === a.id)?.is_default).toBe(false);
    expect(detail.addresses.find((x) => x.id === b.id)?.is_default).toBe(true);
  });

  it("at most 10 addresses per customer (409)", async () => {
    const c = await svc.create(USER, shop, { display_name: "Ayesha" });
    for (let i = 0; i < 10; i++)
      await svc.addAddress(USER, shop, c.id, { ...addr, line1: `House ${i}` });
    expect(await code(svc.addAddress(USER, shop, c.id, addr))).toBe("address_limit");
  });

  it("deleting and updating an address of another customer is a 404", async () => {
    const a = await svc.create(USER, shop, { display_name: "Ayesha" });
    const b = await svc.create(USER, shop, { display_name: "Bilal" });
    const addrA = await svc.addAddress(USER, shop, a.id, addr);
    expect(await code(svc.deleteAddress(USER, shop, b.id, addrA.id))).toBe("address_not_found");
    expect(await code(svc.updateAddress(USER, shop, b.id, addrA.id, { city: "X" }))).toBe(
      "address_not_found",
    );
    await svc.deleteAddress(USER, shop, a.id, addrA.id);
    expect((await svc.get(USER, shop, a.id)).addresses).toEqual([]);
  });

  it("a failed change leaves no audit row", async () => {
    const c = await svc.create(USER, shop, { display_name: "Ayesha" });
    env.audits.length = 0;
    await code(svc.deleteAddress(USER, shop, c.id, "00000000-0000-4000-8000-0000000000ff"));
    expect(env.audits).toEqual([]);
  });
});
