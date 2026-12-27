import { describe, expect, it } from "vitest";
import { createGoogleSheetsConnectionService } from "./connection.js";
import { GOOGLE_SHEETS_SCOPE, signGoogleState } from "./oauth.js";

const SECRET = "test-client-secret-0123456789";
const NOW = 1_800_000_000_000;
const q = { query: async () => ({ rows: [{ id: "a1" }] }) };
const run = (_a: unknown, b: unknown, fn?: (x: typeof q) => unknown) => (fn ?? (b as (x: typeof q) => unknown))(q);

function setup(scopes: string[]) {
  const calls: string[] = [];
  const service = createGoogleSheetsConnectionService({
    tx: { inShopTx: run, inJobTx: run } as never,
    client: {
      exchangeCode: async () => {
        calls.push("exchange");
        return { refreshToken: "r", scopes };
      },
      revoke: async () => undefined,
    },
    credentials: { put: async () => (calls.push("put"), true), get: async () => null, revoke: async () => true },
    app: { clientId: "cid", clientSecret: SECRET },
    outbox: { enqueue: async () => ({ id: "e", inserted: true }) },
    webOrigin: "https://app.example.com/",
    now: () => NOW,
  });
  return { service, calls };
}

describe("google sheets connect", () => {
  it("asks only for drive.file and comes back to our web address", async () => {
    const url = new URL((await setup([]).service.start("u1", { id: "s1" })).authorize_url);
    expect(url.searchParams.get("scope")).toBe(GOOGLE_SHEETS_SCOPE);
    expect(url.searchParams.get("redirect_uri")).toBe("https://app.example.com/google-sheets/callback");
  });
  it("never uses the code when the state is of another shop, another person or too old", async () => {
    const { service, calls } = setup([GOOGLE_SHEETS_SCOPE]);
    for (const state of [
      signGoogleState({ userId: "u1", shopId: "s2" }, SECRET, NOW),
      signGoogleState({ userId: "u2", shopId: "s1" }, SECRET, NOW),
      signGoogleState({ userId: "u1", shopId: "s1" }, SECRET, NOW - 700_000),
    ]) {
      await expect(service.complete("u1", { id: "s1" }, { code: "c", state })).rejects.toMatchObject({ code: "google_sheets_request_invalid" });
    }
    expect(calls).toEqual([]);
  });
  it("stores nothing when the permission was not given", async () => {
    const { service, calls } = setup([]);
    const state = signGoogleState({ userId: "u1", shopId: "s1" }, SECRET, NOW);
    await expect(service.complete("u1", { id: "s1" }, { code: "c", state })).rejects.toMatchObject({ code: "google_sheets_scope_missing" });
    expect(calls).toEqual(["exchange"]);
  });
});
