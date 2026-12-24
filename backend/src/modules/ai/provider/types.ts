/**
 * The contract of the AI provider layer (phase 24A, docs/02 section 5 and docs/05 section 3). One interface, three implementations (OpenAI,
 * Anthropic, Gemini). RULES (docs/05 section 3.1): an adapter never reads the database, never sees a scope, a shop or an agent id (the gateway
 * does, phase 24B), never validates against our own schemas (the gateway does), never computes money (the gateway multiplies tokens by the
 * price of the model in `ai_models`), and never puts a key, a prompt, an answer or a provider's error text into an error, a log or a return value.
 */
export const PROVIDER_KEYS = ["openai", "anthropic", "gemini"] as const;
export type ProviderKey = (typeof PROVIDER_KEYS)[number];

export interface Capabilities {
  /** The model can be made to answer in a JSON shape we give (all three can). */
  structuredOutput: boolean;
  /** The provider has a native mode for it (response format or forced tool). When false the layer asks for JSON in the prompt only. */
  nativeStructuredOutput: boolean;
  vision: boolean;
  audio: boolean;
}

export type JsonSchema = Record<string, unknown>;

export interface StructuredRequest {
  model: string;
  system: string;
  user: string;
  /** A JSON Schema of the answer (type "object"). The adapter passes it on; Zod validation of the result is the gateway's job. */
  schema: JsonSchema;
  /** Letters, digits and underscores, at most 64: some providers name the schema. */
  schemaName: string;
  maxOutputTokens: number;
  /** One try, in milliseconds. Default 30000. */
  timeoutMs?: number;
}

export interface ImageRequest extends StructuredRequest {
  image: { mime: "image/jpeg" | "image/png" | "image/webp"; base64: string };
}

export interface TranscribeRequest {
  model: string;
  audio: { mime: string; filename: string; bytes: Uint8Array };
  /** An ISO 639-1 code (for example "ur"), when known. */
  languageHint?: string;
  timeoutMs?: number;
}

/** Tokens as the provider counted them. Money is the gateway's job. */
export interface Usage {
  input_tokens: number;
  output_tokens: number;
}

export interface StructuredResult {
  /** The answer, parsed as JSON and NOT yet validated. */
  data: unknown;
  usage: Usage;
  /** The model name the provider says it used. */
  model: string;
  provider: ProviderKey;
}

export interface TranscribeResult {
  text: string;
  model: string;
  provider: ProviderKey;
}

export interface AIProviderAdapter {
  readonly key: ProviderKey;
  readonly capabilities: Capabilities;
  extractStructured(req: StructuredRequest): Promise<StructuredResult>;
  /** Throws a permanent error `unsupported` when `capabilities.vision` is false. */
  describeImage(req: ImageRequest): Promise<StructuredResult>;
  /** Throws a permanent error `unsupported` when `capabilities.audio` is false. */
  transcribe(req: TranscribeRequest): Promise<TranscribeResult>;
}

export type AiErrorKind = "transient" | "permanent" | "auth";
export type AiErrorReason =
  | "timeout"
  | "network"
  | "rate_limit"
  | "server"
  | "bad_request"
  | "auth"
  | "bad_output"
  | "unsupported"
  | "circuit_open"
  | "refused";

/**
 * How every failure of a provider call is told (docs/02 section 5): `transient` is tried again, `permanent` never helps (the same request fails
 * again, so there is no fallback either), `auth` means our key or account is wrong (no retry, the fallback may still work). The message holds
 * the provider, the reason and the status number, and NOTHING the provider said: its error body may repeat the prompt.
 */
export class AiProviderError extends Error {
  override readonly name = "AiProviderError";
  constructor(
    readonly kind: AiErrorKind,
    readonly reason: AiErrorReason,
    readonly provider: ProviderKey,
    readonly status: number | null = null,
    /** From the provider's Retry-After header, in seconds, when it gave one. */
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(`ai ${provider} ${kind} ${reason}${status === null ? "" : ` ${status}`}`);
  }
}

export const SCHEMA_NAME = /^[A-Za-z0-9_]{1,64}$/;

export function assertStructuredRequest(r: StructuredRequest, provider: ProviderKey): void {
  const bad = () => new AiProviderError("permanent", "bad_request", provider);
  if (!SCHEMA_NAME.test(r.schemaName)) throw bad();
  if (!r.model || r.model.length > 100) throw bad();
  if (!Number.isInteger(r.maxOutputTokens) || r.maxOutputTokens < 1 || r.maxOutputTokens > 32_000)
    throw bad();
  if (r.schema["type"] !== "object") throw bad();
}
