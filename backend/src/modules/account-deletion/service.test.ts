import { describe, expect, it } from "vitest";
import { HttpError } from "../../problem.js";
import type { AccountDeletionRepo, ShopChoice } from "./repo.js";
import { createAccountDeletionService, mapAccountDeletionDbError } from "./service.js";

// Phase 160: the service checks the request shape and turns the refusals of migration 61 into clear answers. The database does the real work (SQL test of phase 159).
const U = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const T = "33333333-3333-4333-8333-333333333333";
const dbError = (code: string) => Object.assign(new Error("db"), { code });

function fakeRepo(fail?: string): { repo: AccountDeletionRepo; seen: ShopChoice[][] } {
  const seen: ShopChoice[][] = [];
  const maybe = () => (fail === undefined ? Promise.resolve() : Promise.reject(dbError(fail)));
  return {
    seen,
    repo: {
      current: async () => {
        await maybe();
        return null;
      },
      soleOwnerShops: async () => {
        await maybe();
        return [];
      },
      request: async (_u, c) => {
        await maybe();
        seen.push(c);
        return { id: S, dueAt: "2027-01-04T00:00:00Z" };
      },
      cancel: async () => {
        await maybe();
      },
    },
  };
}

describe("account deletion service", () => {
  it("a good request reaches the repo with the choices only (the word DELETE is not passed on)", async () => {
    const { repo, seen } = fakeRepo();
    const r = await createAccountDeletionService({ repo }).request(U, {
      choices: [
        { shop_id: S, choice: "close" },
        { shop_id: T, choice: "transfer", new_owner_user_id: U },
      ],
      confirm: "DELETE",
    });
    expect(r.id).toBe(S);
    expect(seen[0]).toHaveLength(2);
  });
  it("a request without the word DELETE, with another word, with a user id or with a bad choice is 422 and reaches nothing", async () => {
    const { repo, seen } = fakeRepo();
    const svc = createAccountDeletionService({ repo });
    for (const body of [
      { choices: [] },
      { choices: [], confirm: "delete" },
      { choices: [], confirm: "DELETE", user_id: U },
      { choices: [{ shop_id: S, choice: "transfer" }], confirm: "DELETE" },
      { choices: [{ shop_id: S, choice: "close", new_owner_user_id: T }], confirm: "DELETE" },
      { choices: [{ shop_id: "x", choice: "close" }], confirm: "DELETE" },
      { choices: [{ shop_id: S, choice: "sell" }], confirm: "DELETE" },
      null,
    ]) {
      await expect(svc.request(U, body), JSON.stringify(body)).rejects.toMatchObject({
        status: 422,
      });
    }
    expect(seen).toHaveLength(0);
  });
  it("the database codes map to clear answers", async () => {
    const want: Record<string, [number, string]> = {
      CD151: [401, "unauthorized"],
      CD152: [403, "account_not_deletable"],
      CD153: [409, "deletion_already_pending"],
      CD154: [422, "choices_invalid"],
      CD155: [422, "new_owner_invalid"],
      CD156: [404, "no_pending_deletion"],
    };
    for (const [code, [status, name]] of Object.entries(want)) {
      const e = mapAccountDeletionDbError(dbError(code));
      expect(e).toBeInstanceOf(HttpError);
      expect(e).toMatchObject({ status, code: name });
    }
    const other = dbError("XX000");
    expect(mapAccountDeletionDbError(other)).toBe(other);
  });
  it("a refusal of the database reaches the caller through every method", async () => {
    const svc = createAccountDeletionService({ repo: fakeRepo("CD152").repo });
    await expect(svc.current(U)).rejects.toMatchObject({ status: 403 });
    await expect(svc.soleOwnerShops(U)).rejects.toMatchObject({ status: 403 });
    await expect(svc.request(U, { choices: [], confirm: "DELETE" })).rejects.toMatchObject({
      status: 403,
    });
    await expect(svc.cancel(U)).rejects.toMatchObject({ status: 403 });
  });
});
