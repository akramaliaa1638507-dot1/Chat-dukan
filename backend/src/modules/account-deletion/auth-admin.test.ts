import { describe, expect, it } from "vitest";
import { AuthAdminError, createSupabaseAuthAdmin } from "./auth-admin.js";

const U = "11111111-1111-4111-8111-111111111111";
const mk = (status: number | Error) => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (status instanceof Error) throw status;
    return new Response(null, { status });
  }) as unknown as typeof fetch;
  return {
    calls,
    admin: createSupabaseAuthAdmin({
      url: "https://x.supabase.co/",
      serviceKey: "svc-key-svc-key-svc-key",
      fetchImpl,
    }),
  };
};

describe("auth admin delete", () => {
  it("sends one DELETE to the admin users path with the service key", async () => {
    const { admin, calls } = mk(200);
    await admin.deleteUser(U);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`https://x.supabase.co/auth/v1/admin/users/${U}`);
    expect(calls[0]!.init.method).toBe("DELETE");
    expect(calls[0]!.init.headers).toMatchObject({
      Authorization: "Bearer svc-key-svc-key-svc-key",
      apikey: "svc-key-svc-key-svc-key",
    });
  });
  it("204 and 404 (already gone) are success", async () => {
    await mk(204).admin.deleteUser(U);
    await mk(404).admin.deleteUser(U);
  });
  it("429, 5xx and a network error are 'unavailable'; another 4xx is 'rejected'", async () => {
    for (const [s, kind] of [
      [429, "unavailable"],
      [500, "unavailable"],
      [503, "unavailable"],
      [401, "rejected"],
      [403, "rejected"],
      [422, "rejected"],
    ] as const) {
      await expect(mk(s).admin.deleteUser(U), String(s)).rejects.toMatchObject({ kind });
    }
    await expect(mk(new Error("down")).admin.deleteUser(U)).rejects.toBeInstanceOf(AuthAdminError);
  });
  it("a value that is not a user id is refused before any call (no path tricks)", async () => {
    const { admin, calls } = mk(200);
    await expect(admin.deleteUser("../../x")).rejects.toMatchObject({ kind: "rejected" });
    expect(calls).toHaveLength(0);
  });
  it("the error text holds no key and no id", async () => {
    const e = await mk(500)
      .admin.deleteUser(U)
      .catch((x: Error) => x);
    expect(String(e)).not.toContain("svc-key");
    expect(String(e)).not.toContain(U);
  });
});
