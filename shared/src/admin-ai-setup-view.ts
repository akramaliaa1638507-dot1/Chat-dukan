import { adminAiModelRequestSchema, adminAiRouteRequestSchema, type AdminAiModelRequest, type AdminAiRouteRequest, type AdminPromptDetail } from "./admin-ai-setup.js";

/** Phase 268: form rules of the AI set-up screen. The server and the database still decide. */

/** A price as staff read it on the provider's page ("0.15") to millionths. Null when it is not a plain amount. */
export function priceToMicro(text: string): number | null {
  const m = /^(\d{1,9})(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!m) return null;
  return Number(m[1]) * 1_000_000 + Number((m[2] ?? "").padEnd(6, "0"));
}

export interface ModelForm {
  provider: string; model: string; input: string; output: string; audio: string; currency: string;
  structured: boolean; vision: boolean; hears: boolean; active: boolean; reason: string;
}

export function buildModelRequest(f: ModelForm): AdminAiModelRequest | null {
  const input = priceToMicro(f.input);
  const output = priceToMicro(f.output);
  const audio = f.audio.trim() === "" ? null : priceToMicro(f.audio);
  if (input === null || output === null || (f.audio.trim() !== "" && audio === null)) return null;
  const parsed = adminAiModelRequestSchema.safeParse({
    provider: f.provider, model: f.model, input_per_million_micro: input, output_per_million_micro: output, audio_per_minute_micro: audio,
    currency: f.currency.trim().toUpperCase(), supports_structured: f.structured, supports_vision: f.vision, supports_audio: f.hears, active: f.active, reason: f.reason,
  });
  return parsed.success ? parsed.data : null;
}

export interface RouteForm {
  name: string; primary: string; fallback: string; kinds: string[]; vision: boolean; active: boolean; reason: string;
}

/** A model is chosen as "provider/model". A model name may itself contain a slash, a provider never does. */
export function modelKey(provider: string, model: string): string {
  return `${provider}/${model}`;
}
function splitKey(key: string): [string, string] {
  const at = key.indexOf("/");
  return [key.slice(0, at), key.slice(at + 1)];
}

export function buildRouteRequest(f: RouteForm): AdminAiRouteRequest | null {
  if (f.primary === "") return null;
  const [primaryProvider, primaryModel] = splitKey(f.primary);
  const [fallbackProvider, fallbackModel] = f.fallback === "" ? [null, null] : splitKey(f.fallback);
  const parsed = adminAiRouteRequestSchema.safeParse({
    name: f.name.trim(), primary_provider: primaryProvider, primary_model: primaryModel, fallback_provider: fallbackProvider, fallback_model: fallbackModel,
    allowed_kinds: f.kinds, needs_vision: f.vision, active: f.active, reason: f.reason,
  });
  return parsed.success ? parsed.data : null;
}

export type PromptAction = "submit" | "revise" | "approve" | "activate" | "retire";

/** The buttons of a version. Mirrors the state machine trigger of the database (migration 107). Editing has its own button. */
export function promptActions(prompt: Pick<AdminPromptDetail, "status" | "runs">): PromptAction[] {
  switch (prompt.status) {
    case "draft": return ["submit"];
    case "evaluating": return prompt.runs[0]?.outcome === "passed" ? ["approve", "revise"] : ["revise"];
    case "approved": return ["activate", "retire"];
    case "active": return ["retire"];
    // Only a version that was approved once may come back; the database refuses the others.
    case "retired": return ["activate"];
  }
}
