import type { Request, Response } from "express";
import { describe, expect, it } from "vitest";
import type { IdentityStore } from "../identity/store.js";
import { HttpError } from "../problem.js";
import { enforceSecurity, loadSecurity, requireAal2 } from "./security.js";

// These tests call the middleware directly with plain objects, so they need no HTTP server.

function storeWith(
  facts: { emailVerified: boolean; mfaEnrolled: boolean } | "reject",
): IdentityStore {
  return {
    getAccountSecurity: () =>
      facts === "reject" ? Promise.reject(new Error("db down")) : Promise.resolve(facts),
  } as unknown as IdentityStore;
}

function run(
  handler: (req: Request, res: Response, next: (e?: unknown) => void) => unknown,
  req: Partial<Request>,
) {
  return new Promise<{ error: unknown; req: Partial<Request> }>((resolve) => {
    void handler(req as Request, {} as Response, (error?: unknown) => resolve({ error, req }));
  });
}

const auth = (aal: "aal1" | "aal2") => ({ userId: "u1", email: null, aal });

describe("loadSecurity", () => {
  it("combines the token level with the database facts", async () => {
    const { error, req } = await run(
      loadSecurity(storeWith({ emailVerified: true, mfaEnrolled: true })),
      { auth: auth("aal1") },
    );
    expect(error).toBeUndefined();
    expect(req.security).toEqual({ aal: "aal1", mfaEnrolled: true, emailVerified: true });
  });

  it("fails closed when the database cannot answer (no security context, error passed on)", async () => {
    const { error, req } = await run(loadSecurity(storeWith("reject")), { auth: auth("aal2") });
    expect(error).toBeInstanceOf(Error);
    expect(req.security).toBeUndefined();
  });

  it("refuses a request that has no verified auth at all", async () => {
    const { error } = await run(
      loadSecurity(storeWith({ emailVerified: true, mfaEnrolled: false })),
      {},
    );
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(401);
  });
});

describe("enforceSecurity", () => {
  it("lets a clean session through", async () => {
    const { error } = await run(enforceSecurity(true), {
      security: { aal: "aal1", mfaEnrolled: false, emailVerified: true },
    });
    expect(error).toBeUndefined();
  });

  it("answers 401 mfa_required with the step-up header for a password-only token of an enrolled user", async () => {
    const { error } = await run(enforceSecurity(true), {
      security: { aal: "aal1", mfaEnrolled: true, emailVerified: true },
    });
    const e = error as HttpError;
    expect(e.status).toBe(401);
    expect(e.code).toBe("mfa_required");
    expect(e.headers["WWW-Authenticate"]).toContain("insufficient_user_authentication");
  });

  it("answers 403 email_not_verified for an unconfirmed account", async () => {
    const { error } = await run(enforceSecurity(true), {
      security: { aal: "aal2", mfaEnrolled: true, emailVerified: false },
    });
    const e = error as HttpError;
    expect(e.status).toBe(403);
    expect(e.code).toBe("email_not_verified");
  });

  it("answers 500 (closed) when loadSecurity never ran", async () => {
    const { error } = await run(enforceSecurity(true), {});
    expect((error as HttpError).status).toBe(500);
  });
});

describe("requireAal2", () => {
  it("demands aal2 from everyone", async () => {
    const low = await run(requireAal2(), {
      security: { aal: "aal1", mfaEnrolled: false, emailVerified: true },
    });
    expect((low.error as HttpError).code).toBe("mfa_required");
    const high = await run(requireAal2(), {
      security: { aal: "aal2", mfaEnrolled: false, emailVerified: true },
    });
    expect(high.error).toBeUndefined();
  });
});
