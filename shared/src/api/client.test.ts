import { describe, expect, it } from "vitest";
import { createApiClient, ApiError } from "./client.js";
import { getHealth } from "./endpoints.js";

function fakeFetch(status: number, body: unknown): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
}

describe("api client", () => {
  it("parses a valid health response", async () => {
    const client = createApiClient({
      baseUrl: "http://x",
      fetchImpl: fakeFetch(200, {
        status: "ok",
        service: "backend",
        version: "0.1.0",
        time: "2026-01-01T00:00:00.000Z",
      }),
    });
    const result = await getHealth(client);
    expect(result.status).toBe("ok");
  });

  it("rejects a response with the wrong shape", async () => {
    const client = createApiClient({ baseUrl: "http://x", fetchImpl: fakeFetch(200, { nope: 1 }) });
    await expect(getHealth(client)).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("turns a problem+json body into ApiError", async () => {
    const client = createApiClient({
      baseUrl: "http://x",
      fetchImpl: fakeFetch(404, {
        type: "about:blank",
        title: "Not found",
        status: 404,
        code: "not_found",
        request_id: "r1",
      }),
    });
    const err = await getHealth(client).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).requestId).toBe("r1");
  });

  it("put sends a JSON body with the PUT method and the token, and parses the answer", async () => {
    const seen: { method?: string; body?: unknown; auth?: string | null; type?: string | null }[] =
      [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const h = new Headers(init.headers);
      seen.push({
        method: init.method,
        body: init.body,
        auth: h.get("Authorization"),
        type: h.get("Content-Type"),
      });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;
    const client = createApiClient({
      baseUrl: "http://x/",
      getAccessToken: () => "tok",
      fetchImpl,
    });
    const { z } = await import("zod");
    const out = await client.put("/v1/thing", { a: 1 }, z.object({ ok: z.boolean() }));
    expect(out.ok).toBe(true);
    expect(seen[0]).toEqual({
      method: "PUT",
      body: '{"a":1}',
      auth: "Bearer tok",
      type: "application/json",
    });
  });
});

describe("DELETE", () => {
  it("sends the DELETE method and the token, and an answer with no body reaches the schema as null", async () => {
    const seen: { method?: string; body?: unknown; auth?: string | null; type?: string | null }[] =
      [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const h = new Headers(init.headers);
      seen.push({
        method: init.method,
        body: init.body,
        auth: h.get("Authorization"),
        type: h.get("Content-Type"),
      });
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;
    const client = createApiClient({
      baseUrl: "http://x/",
      getAccessToken: () => "tok",
      fetchImpl,
    });
    const { z } = await import("zod");
    expect(await client.delete("/v1/thing/1", z.null())).toBeNull();
    expect(seen[0]).toEqual({ method: "DELETE", body: undefined, auth: "Bearer tok", type: null });
  });

  it("a problem answer is an ApiError, as for every other method", async () => {
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          type: "about:blank",
          title: "Not found",
          status: 404,
          code: "address_not_found",
          request_id: "r1",
        }),
        { status: 404, headers: { "content-type": "application/problem+json" } },
      )) as unknown as typeof fetch;
    const client = createApiClient({ baseUrl: "http://x", fetchImpl });
    const { z } = await import("zod");
    await expect(client.delete("/v1/thing/1", z.null())).rejects.toMatchObject({
      status: 404,
      code: "address_not_found",
    });
  });
});
