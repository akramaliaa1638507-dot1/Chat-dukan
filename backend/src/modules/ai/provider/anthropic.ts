import { DEFAULT_TIMEOUT_MS, int, isObj, postJson } from "./http.js";
import type { HttpOptions } from "./http.js";
import { AiProviderError, assertStructuredRequest } from "./types.js";
import type {
  AIProviderAdapter,
  ImageRequest,
  StructuredRequest,
  StructuredResult,
} from "./types.js";

const URL_MESSAGES = "https://api.anthropic.com/v1/messages";
const VERSION = "2023-06-01";

/**
 * Anthropic (Messages API). Structured output is a FORCED TOOL: one tool whose input schema is ours and `tool_choice` naming it, so the
 * answer arrives as the tool input object. Facts used come from public guides and are NOT yet checked against Anthropic's own documentation
 * (brief item 255): `x-api-key` and `anthropic-version` headers, `content[]` blocks of type `tool_use` with `input`, `usage.input_tokens` and
 * `usage.output_tokens`, images as `{ type: "image", source: { type: "base64", media_type, data } }`. No audio: `transcribe` is unsupported.
 */
export function createAnthropicAdapter(opts: HttpOptions & { apiKey: string }): AIProviderAdapter {
  const doFetch = opts.fetchImpl ?? fetch;
  const headers = { "x-api-key": opts.apiKey, "anthropic-version": VERSION };

  async function call(req: StructuredRequest, userContent: unknown): Promise<StructuredResult> {
    assertStructuredRequest(req, "anthropic");
    const json = await postJson(
      doFetch,
      "anthropic",
      URL_MESSAGES,
      headers,
      {
        model: req.model,
        max_tokens: req.maxOutputTokens,
        system: req.system,
        messages: [{ role: "user", content: userContent }],
        tools: [
          {
            name: req.schemaName,
            description: "Return the answer in this exact shape.",
            input_schema: req.schema,
          },
        ],
        tool_choice: { type: "tool", name: req.schemaName },
      },
      req.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    if (!isObj(json) || !Array.isArray(json["content"]))
      throw new AiProviderError("transient", "bad_output", "anthropic");
    if (json["stop_reason"] === "refusal")
      throw new AiProviderError("permanent", "refused", "anthropic");
    const block = json["content"].find(
      (b: unknown) => isObj(b) && b["type"] === "tool_use" && b["name"] === req.schemaName,
    );
    if (!isObj(block) || !isObj(block["input"]))
      throw new AiProviderError("transient", "bad_output", "anthropic");
    const usage = isObj(json["usage"]) ? json["usage"] : {};
    return {
      data: block["input"],
      usage: {
        input_tokens: int(usage["input_tokens"]),
        output_tokens: int(usage["output_tokens"]),
      },
      model: typeof json["model"] === "string" ? json["model"] : req.model,
      provider: "anthropic",
    };
  }

  return {
    key: "anthropic",
    capabilities: {
      structuredOutput: true,
      nativeStructuredOutput: true,
      vision: true,
      audio: false,
    },
    extractStructured: (req) => call(req, req.user),
    describeImage: (req: ImageRequest) =>
      call(req, [
        {
          type: "image",
          source: { type: "base64", media_type: req.image.mime, data: req.image.base64 },
        },
        { type: "text", text: req.user },
      ]),
    transcribe: () => Promise.reject(new AiProviderError("permanent", "unsupported", "anthropic")),
  };
}
