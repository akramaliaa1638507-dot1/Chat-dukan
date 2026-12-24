import { createAnthropicAdapter } from "./anthropic.js";
import { createGeminiAdapter } from "./gemini.js";
import { createOpenAiAdapter } from "./openai.js";
import type { AIProviderAdapter } from "./types.js";

/** One adapter for each key that is set. A provider without a key is simply not registered: a route that names it falls to its fallback. */
const PROVIDER_HOSTS = new Set([
  "api.openai.com",
  "api.anthropic.com",
  "generativelanguage.googleapis.com",
]);

/**
 * STAGING ONLY (phase 152, config `AI_PROVIDER_BASE_URL_OVERRIDE`, refused in production): sends a call meant for a real provider host to the override address, keeping the path and query,
 * so loadtests/mock-provider can play a slow or failing provider. A call to any other host is not touched.
 */
export function withProviderOverride(doFetch: typeof fetch, override: string): typeof fetch {
  const base = new URL(override);
  return ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    if (typeof input === "string") {
      const u = new URL(input);
      if (PROVIDER_HOSTS.has(u.hostname))
        return doFetch(new URL(`${u.pathname}${u.search}`, base).toString(), init);
    }
    return doFetch(input, init);
  }) as typeof fetch;
}

export function adaptersFromConfig(
  c: {
    OPENAI_API_KEY?: string | undefined;
    ANTHROPIC_API_KEY?: string | undefined;
    GEMINI_API_KEY?: string | undefined;
    AI_PROVIDER_BASE_URL_OVERRIDE?: string | undefined;
  },
  fetchImpl?: typeof fetch,
): AIProviderAdapter[] {
  const o = c.AI_PROVIDER_BASE_URL_OVERRIDE
    ? { fetchImpl: withProviderOverride(fetchImpl ?? fetch, c.AI_PROVIDER_BASE_URL_OVERRIDE) }
    : fetchImpl
      ? { fetchImpl }
      : {};
  const out: AIProviderAdapter[] = [];
  if (c.OPENAI_API_KEY) out.push(createOpenAiAdapter({ ...o, apiKey: c.OPENAI_API_KEY }));
  if (c.ANTHROPIC_API_KEY) out.push(createAnthropicAdapter({ ...o, apiKey: c.ANTHROPIC_API_KEY }));
  if (c.GEMINI_API_KEY) out.push(createGeminiAdapter({ ...o, apiKey: c.GEMINI_API_KEY }));
  return out;
}
