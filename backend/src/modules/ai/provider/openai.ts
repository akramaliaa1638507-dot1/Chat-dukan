import { DEFAULT_TIMEOUT_MS, int, isObj, parseModelJson, postJson, send } from "./http.js";
import type { HttpOptions } from "./http.js";
import { AiProviderError, assertStructuredRequest } from "./types.js";
import type {
  AIProviderAdapter,
  ImageRequest,
  StructuredRequest,
  StructuredResult,
  TranscribeRequest,
  TranscribeResult,
} from "./types.js";

const BASE = "https://api.openai.com/v1";

/**
 * OpenAI (Chat Completions with a JSON schema response format, and audio transcription). Facts used come from public guides and are NOT yet
 * checked against OpenAI's own documentation (brief item 255): `POST /v1/chat/completions` with `response_format.json_schema` (strict) answers
 * `choices[0].message.content` as JSON text and `usage.prompt_tokens` / `completion_tokens`; `POST /v1/audio/transcriptions` takes a multipart
 * form (file, model) and answers `{ text }`. The key goes only in the Authorization header.
 */
export function createOpenAiAdapter(opts: HttpOptions & { apiKey: string }): AIProviderAdapter {
  const doFetch = opts.fetchImpl ?? fetch;
  const auth = { authorization: `Bearer ${opts.apiKey}` };

  async function chat(req: StructuredRequest, userContent: unknown): Promise<StructuredResult> {
    assertStructuredRequest(req, "openai");
    const json = await postJson(
      doFetch,
      "openai",
      `${BASE}/chat/completions`,
      auth,
      {
        model: req.model,
        max_completion_tokens: req.maxOutputTokens,
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: userContent },
        ],
        response_format: {
          type: "json_schema",
          json_schema: { name: req.schemaName, schema: req.schema, strict: true },
        },
      },
      req.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    if (!isObj(json) || !Array.isArray(json["choices"]))
      throw new AiProviderError("transient", "bad_output", "openai");
    const choice = json["choices"][0];
    const message = isObj(choice) && isObj(choice["message"]) ? choice["message"] : null;
    if (message && typeof message["refusal"] === "string" && message["refusal"].length > 0)
      throw new AiProviderError("permanent", "refused", "openai");
    const usage = isObj(json["usage"]) ? json["usage"] : {};
    return {
      data: parseModelJson(message?.["content"], "openai"),
      usage: {
        input_tokens: int(usage["prompt_tokens"]),
        output_tokens: int(usage["completion_tokens"]),
      },
      model: typeof json["model"] === "string" ? json["model"] : req.model,
      provider: "openai",
    };
  }

  return {
    key: "openai",
    capabilities: {
      structuredOutput: true,
      nativeStructuredOutput: true,
      vision: true,
      audio: true,
    },
    extractStructured: (req) => chat(req, req.user),
    describeImage: (req: ImageRequest) =>
      chat(req, [
        { type: "text", text: req.user },
        {
          type: "image_url",
          image_url: { url: `data:${req.image.mime};base64,${req.image.base64}` },
        },
      ]),
    async transcribe(req: TranscribeRequest): Promise<TranscribeResult> {
      const form = new FormData();
      form.append("model", req.model);
      form.append(
        "file",
        new Blob([new Uint8Array(req.audio.bytes)], { type: req.audio.mime }),
        req.audio.filename,
      );
      if (req.languageHint) form.append("language", req.languageHint);
      const res = await send(
        doFetch,
        "openai",
        `${BASE}/audio/transcriptions`,
        { method: "POST", headers: auth, body: form },
        req.timeoutMs ?? 60_000,
      );
      let json: unknown;
      try {
        json = await res.json();
      } catch {
        throw new AiProviderError("transient", "bad_output", "openai", res.status);
      }
      if (!isObj(json) || typeof json["text"] !== "string")
        throw new AiProviderError("transient", "bad_output", "openai", res.status);
      return { text: json["text"], model: req.model, provider: "openai" };
    },
  };
}
