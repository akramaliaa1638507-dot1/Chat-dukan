import type { AiCallContext, AiGateway } from "../gateway/index.js";
import { defang } from "../understanding/prompt-input.js";
import { normalizeText } from "../understanding/normalize.js";
import { IMAGE_ANALYSIS_OUTPUT } from "./schema.js";
import { UNREADABLE_IMAGE, settleImage } from "./settle.js";
import type { SettledImage } from "./settle.js";

/** The prompt task and the route (a row of `ai_routes` with `needs_vision`, chosen by the owner, item 258 and 332) of this stage. */
export const IMAGE_TASK = "image_understanding";
export const IMAGE_ROUTE = "image_understanding";
export const IMAGE_MAX_OUTPUT_TOKENS = 500;
/** The largest picture sent to a provider. WhatsApp pictures are far smaller; the media intake already stops at its own limit. */
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const CAPTION_MAX_CHARS = 300;

const MIMES = { "image/jpeg": true, "image/png": true, "image/webp": true } as const;
type ImageMime = keyof typeof MIMES;

export interface ImageToSend {
  mime: ImageMime;
  base64: string;
}

/** Null for a type the providers do not take (gif, heic, a sticker as webp is fine) or a file over the limit: no call, no cost. */
export function toImageToSend(mime: string, bytes: Uint8Array): ImageToSend | null {
  const m = mime.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!(m in MIMES) || bytes.byteLength === 0 || bytes.byteLength > IMAGE_MAX_BYTES) return null;
  return { mime: m as ImageMime, base64: Buffer.from(bytes).toString("base64") };
}

/** The user text of the call: a fixed line, plus the customer's caption as UNTRUSTED text in one labelled block (same rule as the message). */
export function buildImageUser(caption: string | null): string {
  const c = normalizeText(caption ?? "").text.slice(0, CAPTION_MAX_CHARS);
  return [
    "Describe the attached picture in the required format.",
    "<customer_caption>",
    defang(c),
    "</customer_caption>",
  ].join("\n");
}

export interface ImageInput {
  ctx: AiCallContext;
  image: ImageToSend;
  /** The text the customer sent with the picture, if any. Never trusted. */
  caption: string | null;
}

export type ImageOutcome =
  | { ok: true; result: SettledImage }
  /** `result` is the safe answer (unreadable, a person looks). `status` is a code only. */
  | { ok: false; status: string; result: SettledImage };

/**
 * Stage of the AI pipeline for ONE customer picture (phase 32A, docs/02 section 63). Goes through the AI gateway only (`callPrompt` with
 * kind `image`: the ACTIVE prompt, kill switch, budget, route that needs vision, one repair attempt, run row). The caller never supplies
 * the system text. Never throws: a refusal, a provider failure or a bad answer returns the safe `unreadable` result with the gateway
 * status as the reason, and the caller then hands the picture to the shop. The picture and its text are not logged or stored here.
 */
export async function analyzeImage(
  gateway: Pick<AiGateway, "callPrompt">,
  input: ImageInput,
): Promise<ImageOutcome> {
  try {
    const out = await gateway.callPrompt({
      ctx: input.ctx,
      route: IMAGE_ROUTE,
      kind: "image",
      task: IMAGE_TASK,
      output: IMAGE_ANALYSIS_OUTPUT,
      user: buildImageUser(input.caption),
      maxOutputTokens: IMAGE_MAX_OUTPUT_TOKENS,
      image: input.image,
    });
    if (!out.ok) return { ok: false, status: out.status, result: UNREADABLE_IMAGE };
    return { ok: true, result: settleImage(out.data) };
  } catch {
    return { ok: false, status: "error", result: UNREADABLE_IMAGE };
  }
}
