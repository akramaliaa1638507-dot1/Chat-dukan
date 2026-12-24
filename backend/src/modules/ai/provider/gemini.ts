import { DEFAULT_TIMEOUT_MS, int, isObj, parseModelJson, postJson } from "./http.js";
import type { HttpOptions } from "./http.js";
import { AiProviderError, assertStructuredRequest } from "./types.js";
import type {
  AIProviderAdapter,
  ImageRequest,
  StructuredRequest,
  StructuredResult,
} from "./types.js";

const BASE = "https://generativelanguage.googleapis.com/v1beta/models";

/**
 * Google Gemini (generateContent with a JSON response schema). Facts used come from public guides and are NOT yet checked against Google's own
 * documentation (brief item 255): `POST /v1beta/models/{model}:generateContent` with the key in the `x-goog-api-key` HEADER (never in the URL: URLs
 * are logged), `generationConfig.responseMimeType` "application/json" with `responseSchema` (an OpenAPI subset: a schema it does not accept comes
 * back as a 400, which is a permanent error here), `candidates[0].content.parts[0].text` and `usageMetadata.promptTokenCount` /
 * `candidatesTokenCount`. Audio: not offered in this layer yet.
 */
export function createGeminiAdapter(opts: HttpOptions & { apiKey: string }): AIProviderAdapter {
  const doFetch = opts.fetchImpl ?? fetch;
  const headers = { "x-goog-api-key": opts.apiKey };

  async function call(req: StructuredRequest, parts: unknown[]): Promise<StructuredResult> {
    assertStructuredRequest(req, "gemini");
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(req.model))
      throw new AiProviderError("permanent", "bad_request", "gemini");
    const json = await postJson(
      doFetch,
      "gemini",
      `${BASE}/${req.model}:generateContent`,
      headers,
      {
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: "user", parts }],
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: req.schema,
          maxOutputTokens: req.maxOutputTokens,
        },
      },
      req.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    if (!isObj(json)) throw new AiProviderError("transient", "bad_output", "gemini");
    if (isObj(json["promptFeedback"]) && typeof json["promptFeedback"]["blockReason"] === "string")
      throw new AiProviderError("permanent", "refused", "gemini");
    const cand = Array.isArray(json["candidates"]) ? json["candidates"][0] : null;
    const content = isObj(cand) && isObj(cand["content"]) ? cand["content"] : null;
    const first = content && Array.isArray(content["parts"]) ? content["parts"][0] : null;
    const usage = isObj(json["usageMetadata"]) ? json["usageMetadata"] : {};
    return {
      data: parseModelJson(isObj(first) ? first["text"] : null, "gemini"),
      usage: {
        input_tokens: int(usage["promptTokenCount"]),
        output_tokens: int(usage["candidatesTokenCount"]),
      },
      model: typeof json["modelVersion"] === "string" ? json["modelVersion"] : req.model,
      provider: "gemini",
    };
  }

  return {
    key: "gemini",
    capabilities: {
      structuredOutput: true,
      nativeStructuredOutput: true,
      vision: true,
      audio: false,
    },
    extractStructured: (req) => call(req, [{ text: req.user }]),
    describeImage: (req: ImageRequest) =>
      call(req, [
        { text: req.user },
        { inlineData: { mimeType: req.image.mime, data: req.image.base64 } },
      ]),
    transcribe: () => Promise.reject(new AiProviderError("permanent", "unsupported", "gemini")),
  };
}
