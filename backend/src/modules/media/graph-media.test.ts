import { describe, expect, it } from "vitest";
import { GraphError } from "../whatsapp-connection/graph.js";
import {
  MediaAddressError,
  MediaTooLargeError,
  createGraphMedia,
  isMetaFileUrl,
} from "./graph-media.js";

const TOKEN = "EAAB-secret-token";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function setup(answer: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = ((url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(answer(url, init));
  }) as unknown as typeof fetch;
  return { calls, graph: createGraphMedia({ version: "v23.0", fetchImpl }) };
}

describe("graph media: file address", () => {
  it("reads the address, type, size and hash with the token", async () => {
    const t = setup(() =>
      json({
        url: "https://lookaside.fbsbx.com/x?mid=1",
        mime_type: "image/jpeg",
        sha256: "abc",
        file_size: 1234,
        id: "1",
      }),
    );
    const info = await t.graph.info(TOKEN, "1234567890");
    expect(info).toEqual({
      url: "https://lookaside.fbsbx.com/x?mid=1",
      mimeType: "image/jpeg",
      sha256: "abc",
      fileSize: 1234,
    });
    expect(t.calls[0]?.url).toBe("https://graph.facebook.com/v23.0/1234567890");
    expect((t.calls[0]?.init.headers as Record<string, string>)["Authorization"]).toBe(
      `Bearer ${TOKEN}`,
    );
  });
  it("refuses a file id that is not digits, and an answer without address or type", async () => {
    const t = setup(() => json({ url: "https://lookaside.fbsbx.com/x", mime_type: "image/jpeg" }));
    await expect(t.graph.info(TOKEN, "../me")).rejects.toMatchObject({ kind: "rejected" });
    expect(t.calls).toHaveLength(0);
    await expect(setup(() => json({ id: "1" })).graph.info(TOKEN, "1")).rejects.toMatchObject({
      kind: "rejected",
    });
  });
  it("tells 'no' from 'try later'", async () => {
    await expect(setup(() => json({}, 404)).graph.info(TOKEN, "1")).rejects.toMatchObject({
      kind: "rejected",
      status: 404,
    });
    await expect(setup(() => json({}, 500)).graph.info(TOKEN, "1")).rejects.toMatchObject({
      kind: "unavailable",
    });
    await expect(setup(() => json({}, 429)).graph.info(TOKEN, "1")).rejects.toBeInstanceOf(
      GraphError,
    );
  });
});

describe("graph media: download", () => {
  const URL_ = "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1";
  it("returns the bytes, sending the token", async () => {
    const t = setup(() => new Response(new Uint8Array([1, 2, 3, 4])));
    const bytes = await t.graph.download(TOKEN, URL_, 100);
    expect([...bytes]).toEqual([1, 2, 3, 4]);
    expect((t.calls[0]?.init.headers as Record<string, string>)["Authorization"]).toBe(
      `Bearer ${TOKEN}`,
    );
  });
  it("stops at the size limit, by the header and by counting", async () => {
    await expect(
      setup(
        () => new Response(new Uint8Array(10), { headers: { "content-length": "999" } }),
      ).graph.download(TOKEN, URL_, 100),
    ).rejects.toBeInstanceOf(MediaTooLargeError);
    await expect(
      setup(() => new Response(new Uint8Array(500))).graph.download(TOKEN, URL_, 100),
    ).rejects.toBeInstanceOf(MediaTooLargeError);
  });
  it("sends the token only to Meta hosts over https", async () => {
    const t = setup(() => new Response(new Uint8Array([1])));
    for (const bad of [
      "http://lookaside.fbsbx.com/x",
      "https://evil.example/x",
      "https://fbsbx.com.evil.example/x",
      "https://user:pw@lookaside.fbsbx.com/x",
      "not a url",
    ]) {
      await expect(t.graph.download(TOKEN, bad, 100)).rejects.toBeInstanceOf(MediaAddressError);
    }
    expect(t.calls).toHaveLength(0);
    expect(isMetaFileUrl("https://mmg.whatsapp.net/v/t62/file")).toBe(true);
  });
  it("tells 'no' from 'try later' for the file too", async () => {
    await expect(
      setup(() => new Response("x", { status: 410 })).graph.download(TOKEN, URL_, 100),
    ).rejects.toMatchObject({ kind: "rejected" });
    await expect(
      setup(() => new Response("x", { status: 502 })).graph.download(TOKEN, URL_, 100),
    ).rejects.toMatchObject({ kind: "unavailable" });
  });
});
