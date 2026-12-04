import { createAnthropicAdapter } from "./anthropic.js";
import { createGeminiAdapter } from "./gemini.js";
import { createOpenAiAdapter } from "./openai.js";
import type { AIProviderAdapter } from "./types.js";

/** One adapter for each key that is set. A provider without a key is simply not registered: a route that names it falls to its fallback. */
export function adaptersFromConfig(c: { OPENAI_API_KEY?: string | undefined; ANTHROPIC_API_KEY?: string | undefined; GEMINI_API_KEY?: string | undefined }, fetchImpl?: typeof fetch): AIProviderAdapter[] {
  const o = fetchImpl ? { fetchImpl } : {};
  const out: AIProviderAdapter[] = [];
  if (c.OPENAI_API_KEY) out.push(createOpenAiAdapter({ ...o, apiKey: c.OPENAI_API_KEY }));
  if (c.ANTHROPIC_API_KEY) out.push(createAnthropicAdapter({ ...o, apiKey: c.ANTHROPIC_API_KEY }));
  if (c.GEMINI_API_KEY) out.push(createGeminiAdapter({ ...o, apiKey: c.GEMINI_API_KEY }));
  return out;
}
