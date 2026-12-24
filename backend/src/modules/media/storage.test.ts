import { describe, expect, it } from "vitest";
import { MEDIA_BUCKET, StorageError, createMediaStorage } from "./storage.js";

const URL_ = "https://abc.supabase.co";
const KEY = "service-role-key-0123456789";

function setup(answer: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = ((url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(answer(url, init));
  }) as unknown as typeof fetch;
  return { calls, storage: createMediaStorage({ url: `${URL_}/`, serviceKey: KEY, fetchImpl }) };
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("media storage", () => {
  it("creates a PRIVATE bucket and accepts one that exists", async () => {
    const t = setup(() => json({ statusCode: "409" }, 409));
    await t.storage.ensureBucket();
    expect(t.calls[0]?.url).toBe(`${URL_}/storage/v1/bucket`);
    expect(JSON.parse(String(t.calls[0]?.init.body))).toEqual({
      id: MEDIA_BUCKET,
      name: MEDIA_BUCKET,
      public: false,
    });
    const t2 = setup(() => json({ statusCode: "409", error: "Duplicate" }, 400));
    await t2.storage.ensureBucket();
  });

  it("uploads with the key, the type and upsert", async () => {
    const t = setup(() => json({ Key: "x" }));
    await t.storage.upload("shop/msg", new Uint8Array([1, 2, 3]), "image/jpeg");
    const c = t.calls[0];
    expect(c?.url).toBe(`${URL_}/storage/v1/object/${MEDIA_BUCKET}/shop/msg`);
    const h = c?.init.headers as Record<string, string>;
    expect(h["Authorization"]).toBe(`Bearer ${KEY}`);
    expect(h["Content-Type"]).toBe("image/jpeg");
    expect(h["x-upsert"]).toBe("true");
  });

  it("separates 'no' from 'try later', and never puts the key in the error", async () => {
    const no = setup(() => json({}, 403));
    await expect(no.storage.upload("a/b", new Uint8Array([1]), "image/png")).rejects.toMatchObject({
      kind: "rejected",
      status: 403,
    });
    const later = setup(() => json({}, 503));
    await expect(
      later.storage.upload("a/b", new Uint8Array([1]), "image/png"),
    ).rejects.toMatchObject({ kind: "unavailable", status: 503 });
    const slow = setup(() => json({}, 429));
    await expect(slow.storage.remove("a/b")).rejects.toMatchObject({ kind: "unavailable" });
    const down = createMediaStorage({
      url: URL_,
      serviceKey: KEY,
      fetchImpl: (() => Promise.reject(new Error(KEY))) as unknown as typeof fetch,
    });
    const err = await down.upload("a/b", new Uint8Array([1]), "image/png").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(StorageError);
    expect(String((err as Error).message)).not.toContain(KEY);
  });

  it("counts a file that is already gone as deleted", async () => {
    await setup(() => json({}, 404)).storage.remove("a/b");
    await setup(() => json({ statusCode: "404" }, 400)).storage.remove("a/b");
    await expect(setup(() => json({}, 500)).storage.remove("a/b")).rejects.toBeInstanceOf(
      StorageError,
    );
  });

  it("builds a full signed link, and forces a download when asked", async () => {
    const t = setup(() => json({ signedURL: `/object/sign/${MEDIA_BUCKET}/a/b?token=T` }));
    const url = await t.storage.signedUrl("a/b", 300, "file");
    expect(url).toBe(`${URL_}/storage/v1/object/sign/${MEDIA_BUCKET}/a/b?token=T&download=file`);
    expect(JSON.parse(String(t.calls[0]?.init.body))).toEqual({ expiresIn: 300 });
    const plain = await setup(() =>
      json({ signedURL: `/storage/v1/object/sign/${MEDIA_BUCKET}/a/b?token=T` }),
    ).storage.signedUrl("a/b", 60);
    expect(plain).toBe(`${URL_}/storage/v1/object/sign/${MEDIA_BUCKET}/a/b?token=T`);
  });

  it("keeps every link on the project's own host, and refuses an answer without a link", async () => {
    const url = await setup(() => json({ signedURL: "https://evil.example/x" })).storage.signedUrl(
      "a/b",
      60,
    );
    expect(url.startsWith(`${URL_}/storage/v1/`)).toBe(true);
    await expect(setup(() => json({})).storage.signedUrl("a/b", 60)).rejects.toBeInstanceOf(
      StorageError,
    );
  });

  it("reads a file with the service key, from the authenticated path (phase 31B)", async () => {
    const t = setup(() => new Response(new Uint8Array([9, 8, 7]), { status: 200 }));
    const bytes = await t.storage.download("shop/msg", 100);
    expect([...bytes]).toEqual([9, 8, 7]);
    expect(t.calls[0]?.url).toBe(
      `${URL_}/storage/v1/object/authenticated/${MEDIA_BUCKET}/shop/msg`,
    );
    expect(t.calls[0]?.init.method).toBe("GET");
    expect((t.calls[0]?.init.headers as Record<string, string>)["Authorization"]).toBe(
      `Bearer ${KEY}`,
    );
  });

  it("refuses a file over the limit, a missing file (final) and a failing storage (try later)", async () => {
    const big = setup(() => new Response(new Uint8Array(11), { status: 200 }));
    await expect(big.storage.download("a/b", 10)).rejects.toMatchObject({ kind: "rejected" });
    const gone = setup(() => json({}, 404));
    await expect(gone.storage.download("a/b", 10)).rejects.toMatchObject({
      kind: "rejected",
      status: 404,
    });
    const down = setup(() => json({}, 503));
    await expect(down.storage.download("a/b", 10)).rejects.toMatchObject({
      kind: "unavailable",
      status: 503,
    });
  });
});
