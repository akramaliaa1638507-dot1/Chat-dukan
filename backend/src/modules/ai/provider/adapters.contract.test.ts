import { describe, expect, it } from "vitest";
import { createAnthropicAdapter } from "./anthropic.js";
import { createGeminiAdapter } from "./gemini.js";
import { createOpenAiAdapter } from "./openai.js";
import { AiProviderError } from "./types.js";
import type { AIProviderAdapter, ProviderKey, StructuredRequest } from "./types.js";

/** The contract every adapter must meet (docs/02 section 5: error classification, capability declaration), run against all three with a fake `fetch`. Never calls a real provider. */
const KEY = "sk-test-secret-key-0123456789";
const DATA = { a: "hello" };
const REQ: StructuredRequest = {
  model: "model-1",
  system: "SYSTEM-TEXT",
  user: "USER-TEXT-12345",
  schema: { type: "object", properties: { a: { type: "string" } } },
  schemaName: "answer",
  maxOutputTokens: 100,
};
const IMAGE = { mime: "image/png" as const, base64: "QUJDREVGRw==" };

interface Case {
  key: ProviderKey;
  make: (f: typeof fetch) => AIProviderAdapter;
  okBody: (data: unknown) => unknown;
  /** Where the key must be (a header name), and a header that must NOT carry it. */
  keyHeader: string;
  audio: boolean;
}

const cases: Case[] = [
  {
    key: "openai",
    make: (f) => createOpenAiAdapter({ apiKey: KEY, fetchImpl: f }),
    okBody: (d) => ({
      model: "gpt-served",
      choices: [{ message: { content: JSON.stringify(d) } }],
      usage: { prompt_tokens: 11, completion_tokens: 7 },
    }),
    keyHeader: "authorization",
    audio: true,
  },
  {
    key: "anthropic",
    make: (f) => createAnthropicAdapter({ apiKey: KEY, fetchImpl: f }),
    okBody: (d) => ({
      model: "claude-served",
      content: [{ type: "tool_use", name: "answer", input: d }],
      usage: { input_tokens: 11, output_tokens: 7 },
    }),
    keyHeader: "x-api-key",
    audio: false,
  },
  {
    key: "gemini",
    make: (f) => createGeminiAdapter({ apiKey: KEY, fetchImpl: f }),
    okBody: (d) => ({
      modelVersion: "gem-served",
      candidates: [{ content: { parts: [{ text: JSON.stringify(d) }] } }],
      usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 7 },
    }),
    keyHeader: "x-goog-api-key",
    audio: false,
  },
];

interface Seen {
  url: string;
  init: RequestInit;
}
const answer = (
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): { f: typeof fetch; seen: Seen[] } => {
  const seen: Seen[] = [];
  const f = ((url: string, init: RequestInit) => {
    seen.push({ url, init });
    return Promise.resolve(new Response(JSON.stringify(body), { status, headers }));
  }) as unknown as typeof fetch;
  return { f, seen };
};
async function failure(p: Promise<unknown>): Promise<AiProviderError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AiProviderError) return e;
    throw e;
  }
  throw new Error("expected an AiProviderError");
}

for (const c of cases) {
  describe(`adapter contract: ${c.key}`, () => {
    it("declares its capabilities", () => {
      const a = c.make(answer(200, {}).f);
      expect(a.key).toBe(c.key);
      expect(a.capabilities).toMatchObject({
        structuredOutput: true,
        vision: true,
        audio: c.audio,
      });
    });

    it("returns the parsed answer, the tokens and the provider, and does not validate against our schemas", async () => {
      const { f } = answer(200, c.okBody(DATA));
      const out = await c.make(f).extractStructured(REQ);
      expect(out.data).toEqual(DATA);
      expect(out.usage).toEqual({ input_tokens: 11, output_tokens: 7 });
      expect(out.provider).toBe(c.key);
      expect(out.model).toMatch(/served/);
    });

    it("sends the key only in its header, never in the URL or the body, and does not follow redirects", async () => {
      const { f, seen } = answer(200, c.okBody(DATA));
      await c.make(f).extractStructured(REQ);
      const s = seen[0] as Seen;
      expect(s.url).not.toContain(KEY);
      expect(String(s.init.body)).not.toContain(KEY);
      const headers = s.init.headers as Record<string, string>;
      expect(
        Object.entries(headers)
          .filter(([, v]) => v.includes(KEY))
          .map(([k]) => k.toLowerCase()),
      ).toEqual([c.keyHeader]);
      expect(s.init.redirect).toBe("error");
      expect(s.init.signal).toBeInstanceOf(AbortSignal);
    });

    it("sends the system text, the user text and the schema", async () => {
      const { f, seen } = answer(200, c.okBody(DATA));
      await c.make(f).extractStructured(REQ);
      const body = String((seen[0] as Seen).init.body);
      expect(body).toContain("SYSTEM-TEXT");
      expect(body).toContain("USER-TEXT-12345");
      expect(body).toContain('"properties"');
    });

    it("describeImage sends the picture", async () => {
      const { f, seen } = answer(200, c.okBody(DATA));
      const out = await c.make(f).describeImage({ ...REQ, image: IMAGE });
      expect(out.data).toEqual(DATA);
      expect(String((seen[0] as Seen).init.body)).toContain(IMAGE.base64);
    });

    it("classifies the status codes", async () => {
      const table: [number, string, string][] = [
        [401, "auth", "auth"],
        [403, "auth", "auth"],
        [429, "transient", "rate_limit"],
        [500, "transient", "server"],
        [503, "transient", "server"],
        [408, "transient", "server"],
        [400, "permanent", "bad_request"],
        [404, "permanent", "bad_request"],
        [422, "permanent", "bad_request"],
      ];
      for (const [status, kind, reason] of table) {
        const e = await failure(
          c
            .make(answer(status, { error: { message: "USER-TEXT-12345" } }).f)
            .extractStructured(REQ),
        );
        expect([status, e.kind, e.reason]).toEqual([status, kind, reason]);
        expect(e.status).toBe(status);
      }
    });

    it("keeps Retry-After of a 429 (whole seconds only, at most 10 minutes)", async () => {
      expect(
        (await failure(c.make(answer(429, {}, { "retry-after": "7" }).f).extractStructured(REQ)))
          .retryAfterSeconds,
      ).toBe(7);
      expect(
        (
          await failure(
            c.make(answer(429, {}, { "retry-after": "99999" }).f).extractStructured(REQ),
          )
        ).retryAfterSeconds,
      ).toBe(600);
      expect(
        (
          await failure(
            c
              .make(answer(429, {}, { "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" }).f)
              .extractStructured(REQ),
          )
        ).retryAfterSeconds,
      ).toBeNull();
    });

    it("a network failure or a time out is transient", async () => {
      const net = (() => Promise.reject(new Error("socket hang up"))) as unknown as typeof fetch;
      const slow = (() =>
        Promise.reject(
          Object.assign(new Error("timed out"), { name: "TimeoutError" }),
        )) as unknown as typeof fetch;
      expect(await failure(c.make(net).extractStructured(REQ))).toMatchObject({
        kind: "transient",
        reason: "network",
      });
      expect(await failure(c.make(slow).extractStructured(REQ))).toMatchObject({
        kind: "transient",
        reason: "timeout",
      });
    });

    it("an unreadable or wrong-shaped answer is a transient bad_output", async () => {
      const notJson = (() =>
        Promise.resolve(new Response("<html>", { status: 200 }))) as unknown as typeof fetch;
      expect(await failure(c.make(notJson).extractStructured(REQ))).toMatchObject({
        kind: "transient",
        reason: "bad_output",
      });
      expect(
        await failure(c.make(answer(200, { unexpected: true }).f).extractStructured(REQ)),
      ).toMatchObject({ kind: "transient", reason: "bad_output" });
    });

    it("an error never holds the key, the prompt or the provider's own words", async () => {
      const e = await failure(
        c
          .make(answer(400, { error: { message: "USER-TEXT-12345 and " + KEY } }).f)
          .extractStructured(REQ),
      );
      expect(e.message).not.toContain(KEY);
      expect(e.message).not.toContain("USER-TEXT");
      expect(JSON.stringify(e)).not.toContain(KEY);
    });

    it("refuses a bad request before any call", async () => {
      const { f, seen } = answer(200, c.okBody(DATA));
      const a = c.make(f);
      for (const bad of [
        { ...REQ, schemaName: "has space" },
        { ...REQ, maxOutputTokens: 0 },
        { ...REQ, schema: { type: "array" } },
        { ...REQ, model: "" },
      ]) {
        expect(await failure(a.extractStructured(bad))).toMatchObject({
          kind: "permanent",
          reason: "bad_request",
        });
      }
      expect(seen).toHaveLength(0);
    });

    it(c.audio ? "transcribes" : "says transcription is unsupported", async () => {
      const audio = { mime: "audio/ogg", filename: "a.ogg", bytes: new Uint8Array([1, 2, 3]) };
      if (c.audio) {
        const out = await c
          .make(answer(200, { text: "salam" }).f)
          .transcribe({ model: "whisper-1", audio, languageHint: "ur" });
        expect(out).toMatchObject({ text: "salam", provider: c.key });
      } else {
        expect(
          await failure(c.make(answer(200, {}).f).transcribe({ model: "m", audio })),
        ).toMatchObject({ kind: "permanent", reason: "unsupported" });
      }
    });
  });
}

describe("provider specifics", () => {
  it("OpenAI: a refusal is permanent", async () => {
    const f = answer(200, { choices: [{ message: { content: null, refusal: "I cannot" } }] }).f;
    expect(
      await failure(createOpenAiAdapter({ apiKey: KEY, fetchImpl: f }).extractStructured(REQ)),
    ).toMatchObject({ kind: "permanent", reason: "refused" });
  });
  it("OpenAI: tolerates a JSON answer wrapped in a code fence", async () => {
    const f = answer(200, {
      choices: [{ message: { content: '```json\n{"a":"x"}\n```' } }],
      usage: {},
    }).f;
    expect(
      (await createOpenAiAdapter({ apiKey: KEY, fetchImpl: f }).extractStructured(REQ)).data,
    ).toEqual({ a: "x" });
  });
  it("Anthropic: forces the tool and sends the version header", async () => {
    const { f, seen } = answer(200, cases[1]?.okBody(DATA));
    await createAnthropicAdapter({ apiKey: KEY, fetchImpl: f }).extractStructured(REQ);
    const s = seen[0] as Seen;
    expect(JSON.parse(String(s.init.body)).tool_choice).toEqual({ type: "tool", name: "answer" });
    expect((s.init.headers as Record<string, string>)["anthropic-version"]).toBeTruthy();
  });
  it("Anthropic: an answer without the tool block is a bad output, a refusal is permanent", async () => {
    const a = (f: typeof fetch) => createAnthropicAdapter({ apiKey: KEY, fetchImpl: f });
    expect(
      await failure(
        a(answer(200, { content: [{ type: "text", text: "hi" }] }).f).extractStructured(REQ),
      ),
    ).toMatchObject({ kind: "transient", reason: "bad_output" });
    expect(
      await failure(
        a(answer(200, { content: [], stop_reason: "refusal" }).f).extractStructured(REQ),
      ),
    ).toMatchObject({ kind: "permanent", reason: "refused" });
  });
  it("Gemini: the model goes in the path, a model with a slash is refused, a blocked prompt is permanent", async () => {
    const { f, seen } = answer(200, cases[2]?.okBody(DATA));
    const g = createGeminiAdapter({ apiKey: KEY, fetchImpl: f });
    await g.extractStructured(REQ);
    expect((seen[0] as Seen).url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/model-1:generateContent",
    );
    expect(await failure(g.extractStructured({ ...REQ, model: "a/b" }))).toMatchObject({
      kind: "permanent",
      reason: "bad_request",
    });
    const blocked = answer(200, { promptFeedback: { blockReason: "SAFETY" } }).f;
    expect(
      await failure(
        createGeminiAdapter({ apiKey: KEY, fetchImpl: blocked }).extractStructured(REQ),
      ),
    ).toMatchObject({ kind: "permanent", reason: "refused" });
  });
});
