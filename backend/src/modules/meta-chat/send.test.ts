import { describe, expect, it, vi } from "vitest";
import { createMetaClient, splitByBytes } from "./client.js";

const answer = (status: number, body: object) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
const send = (status: number, body: object) => createMetaClient({ version: "v26.0", fetchFn: answer(status, body) }).sendText("t", "u", "hi");

describe("meta send client", () => {
  it("maps Meta's answers", async () => {
    expect(await send(200, { message_id: "m1" })).toEqual({ kind: "ok", messageId: "m1" });
    expect(await send(400, { error: { code: 190 } })).toEqual({ kind: "rejected", reason: "bad_token" });
    expect(await send(400, { error: { code: 613 } })).toEqual({ kind: "retry_later" });
    expect(await send(400, { error: { code: 100 } })).toEqual({ kind: "rejected", reason: "meta_rejected" });
  });
  it("splits by bytes", () => {
    const parts = splitByBytes("ا".repeat(600));
    expect(parts.map((p) => p.length)).toEqual([500, 100]);
  });
});
