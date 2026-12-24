import { describe, expect, it } from "vitest";
import { DeliveryError, createExpoSender, createSendGridSender } from "./providers.js";

const reply = (status: number, body: unknown = {}): typeof fetch =>
  (() =>
    Promise.resolve(new Response(JSON.stringify(body), { status }))) as unknown as typeof fetch;
const failing: typeof fetch = (() =>
  Promise.reject(new Error("socket hang up"))) as unknown as typeof fetch;

async function kind(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof DeliveryError) return `${e.kind}:${e.status}`;
    throw e;
  }
  return "ok";
}

describe("SendGrid sender", () => {
  const make = (f: typeof fetch) =>
    createSendGridSender({
      apiKey: "SG.secret-key-secret-key",
      from: "alerts@example.test",
      fetchImpl: f,
    });
  const msg = { subject: "s", text: "t" };

  it("sends the key as a bearer header and the address in the body, and accepts 202", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const f = ((url: string, init: RequestInit) => {
      seen = { url, init };
      return Promise.resolve(new Response(null, { status: 202 }));
    }) as unknown as typeof fetch;
    await make(f).send("owner@example.test", msg);
    expect(seen).not.toBeNull();
    const s = seen as unknown as { url: string; init: RequestInit };
    expect(s.url).toBe("https://api.sendgrid.com/v3/mail/send");
    expect((s.init.headers as Record<string, string>)["authorization"]).toBe(
      "Bearer SG.secret-key-secret-key",
    );
    expect(JSON.parse(s.init.body as string).personalizations[0].to[0].email).toBe(
      "owner@example.test",
    );
  });

  it("calls a 4xx rejected and a 429, a 5xx or a network failure unavailable, with no key or address in the error", async () => {
    expect(await kind(make(reply(400)).send("a@b.test", msg))).toBe("rejected:400");
    expect(await kind(make(reply(401)).send("a@b.test", msg))).toBe("rejected:401");
    expect(await kind(make(reply(429)).send("a@b.test", msg))).toBe("unavailable:429");
    expect(await kind(make(reply(503)).send("a@b.test", msg))).toBe("unavailable:503");
    expect(await kind(make(failing).send("a@b.test", msg))).toBe("unavailable:null");
    const err = await make(reply(400))
      .send("a@b.test", msg)
      .catch((e: Error) => e);
    expect((err as Error).message).not.toMatch(/SG\.|a@b\.test/);
  });
});

describe("Expo sender", () => {
  const msg = { title: "t", body: "b", data: { notificationId: "n" } };
  const T1 = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]";
  const T2 = "ExponentPushToken[bbbbbbbbbbbbbbbbbbbbbb]";

  it("sends nothing for no tokens", async () => {
    expect(await createExpoSender({ fetchImpl: failing }).send([], msg)).toEqual({
      invalidTokens: [],
    });
  });

  it("returns the tokens Expo says are dead", async () => {
    const f = reply(200, {
      data: [{ status: "ok" }, { status: "error", details: { error: "DeviceNotRegistered" } }],
    });
    expect(await createExpoSender({ fetchImpl: f }).send([T1, T2], msg)).toEqual({
      invalidTokens: [T2],
    });
  });

  it("does not call another error a dead token", async () => {
    const f = reply(200, {
      data: [{ status: "error", details: { error: "MessageRateExceeded" } }],
    });
    expect(await createExpoSender({ fetchImpl: f }).send([T1], msg)).toEqual({ invalidTokens: [] });
  });

  it("adds the access token only when one is set", async () => {
    const seen: Record<string, string>[] = [];
    const f = ((_u: string, init: RequestInit) => {
      seen.push(init.headers as Record<string, string>);
      return Promise.resolve(
        new Response(JSON.stringify({ data: [{ status: "ok" }] }), { status: 200 }),
      );
    }) as unknown as typeof fetch;
    await createExpoSender({ fetchImpl: f }).send([T1], msg);
    await createExpoSender({ fetchImpl: f, accessToken: "x".repeat(24) }).send([T1], msg);
    expect(seen[0]?.["authorization"]).toBeUndefined();
    expect(seen[1]?.["authorization"]).toBe(`Bearer ${"x".repeat(24)}`);
  });

  it("calls an unreadable answer or a 5xx unavailable and a 4xx rejected", async () => {
    expect(
      await kind(createExpoSender({ fetchImpl: reply(200, { nope: 1 }) }).send([T1], msg)),
    ).toBe("unavailable:200");
    expect(await kind(createExpoSender({ fetchImpl: reply(500) }).send([T1], msg))).toBe(
      "unavailable:500",
    );
    expect(await kind(createExpoSender({ fetchImpl: reply(400) }).send([T1], msg))).toBe(
      "rejected:400",
    );
  });
});
