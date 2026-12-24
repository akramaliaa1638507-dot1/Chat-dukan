import { describe, expect, it } from "vitest";
import {
  clearAdminFlag,
  getAdminRole,
  listAdminFlagChanges,
  listAdminFlags,
  setAdminFlag,
} from "./feature-flags-admin-endpoints.js";
import type { ApiClient } from "./client.js";

// Phase 149: the five calls of the admin flags screen go to the routes of phase 148, with the bodies as given and nothing else.
function fake() {
  const seen: { method: string; path: string; body?: unknown }[] = [];
  const answer = (): Promise<never> => Promise.reject(new Error("stop"));
  const client = {
    get: (path: string) => (seen.push({ method: "get", path }), answer()),
    post: (path: string, body: unknown) => (seen.push({ method: "post", path, body }), answer()),
  } as unknown as ApiClient;
  return { client, seen };
}

describe("feature flags admin endpoints", () => {
  it("each call uses its route", async () => {
    const { client, seen } = fake();
    const body = {
      flag_key: "country.enabled",
      scope: "country" as const,
      scope_value: "PK",
      reason: "launch",
    };
    await Promise.allSettled([
      getAdminRole(client),
      listAdminFlags(client),
      listAdminFlagChanges(client, 20),
      setAdminFlag(client, { ...body, enabled: true }),
      clearAdminFlag(client, body),
    ]);
    expect(seen).toEqual([
      { method: "get", path: "/v1/admin/company-ai/me" },
      { method: "get", path: "/v1/admin/feature-flags" },
      { method: "get", path: "/v1/admin/feature-flags/changes?limit=20" },
      { method: "post", path: "/v1/admin/feature-flags/set", body: { ...body, enabled: true } },
      { method: "post", path: "/v1/admin/feature-flags/clear", body },
    ]);
  });
});
