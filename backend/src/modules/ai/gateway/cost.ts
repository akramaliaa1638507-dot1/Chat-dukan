import type { ModelPrice } from "./types.js";
import type { Usage } from "../provider/index.js";

/** Integer money only. Rounds UP so we never undercount. Prices are micro-units per million tokens. */
export function computeCostMicro(usage: Usage, price: ModelPrice): number {
  const raw =
    BigInt(usage.input_tokens) * BigInt(price.inputPerMillionMicro) +
    BigInt(usage.output_tokens) * BigInt(price.outputPerMillionMicro);
  const million = 1_000_000n;
  const cost = (raw + million - 1n) / million;
  if (cost > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("ai cost overflow");
  return Number(cost);
}

/**
 * Phase 31A: a provider does not tell us how long the audio was, so the length is ESTIMATED from the file size, on the safe side: a voice
 * note is Opus, which is at least about 12 kilobits a second, so 1500 bytes are at most one second. The estimate is therefore never
 * shorter than the real length by much, and the cost is never undercounted (brief item 38: reports show estimates, not invoices).
 */
export const AUDIO_BYTES_PER_SECOND = 1500;
/** The largest file the gateway sends (the transcription limit of the first provider). */
export const AUDIO_MAX_BYTES = 25 * 1024 * 1024;

export function estimateAudioSeconds(bytes: number): number {
  if (!Number.isSafeInteger(bytes) || bytes <= 0) return 0;
  return Math.max(1, Math.ceil(bytes / AUDIO_BYTES_PER_SECOND));
}

/** Integer money, rounded UP: seconds times the per minute price over 60. */
export function computeAudioCostMicro(seconds: number, perMinuteMicro: number): number {
  const raw = BigInt(seconds) * BigInt(perMinuteMicro);
  const cost = (raw + 59n) / 60n;
  if (cost > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("ai cost overflow");
  return Number(cost);
}

/**
 * Phase 33-2A: the WORST CASE cost of one call, computed BEFORE the call from what we are about to send. Integer money, rounded up.
 * Input: one token for every character (code point) of the system text and the user text, which is at or above the real count for
 * Urdu script and mixed text and far above it for plain English, plus a fixed allowance for a picture. Output: the full `maxOutputTokens`.
 * It is an upper bound on purpose: a call that could cost more than the shop allows is not started. It is never used as the cost
 * that is recorded (the recorded cost is still computed from the real usage the provider reports).
 */
export const IMAGE_INPUT_TOKEN_ALLOWANCE = 3000;

export function estimateInputTokens(texts: readonly string[], hasImage: boolean): number {
  let n = hasImage ? IMAGE_INPUT_TOKEN_ALLOWANCE : 0;
  for (const t of texts) n += Array.from(t).length;
  return n;
}

export function estimateCallCostMicro(
  inputTokens: number,
  maxOutputTokens: number,
  price: ModelPrice,
): number {
  return computeCostMicro({ input_tokens: inputTokens, output_tokens: maxOutputTokens }, price);
}
