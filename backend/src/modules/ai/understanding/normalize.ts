/**
 * Intake normalization (phase 26, docs/02 section 14 stage 1). PURE code, no AI, no database: the same text always gives the same result.
 * It makes mixed Urdu, Roman Urdu and English messages easier for the model and for the matching of phase 27, and it never changes the
 * meaning. The original text stays in the message row; only the copy sent to the model is normalized. Language detection here is only
 * a hint (docs/02: advisory), the model's own `language` field is also advisory.
 */
export const MAX_MESSAGE_CHARS = 2000;

export type TextScript = "urdu_script" | "latin" | "mixed" | "none";
export interface NormalizedText {
  text: string;
  script: TextScript;
  /** The input was longer than MAX_MESSAGE_CHARS and was cut. */
  truncated: boolean;
  /** At least one character was rewritten. */
  changed: boolean;
}

// Invisible controls and direction marks people paste by accident (and use to hide text): zero width, bidi controls, BOM.
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;
// Tatweel and Arabic marks (harakat): spelling does not depend on them in chat text.
const MARKS = /\u0640|[\u064B-\u065F]|\u0670/g;

const DIGITS: Readonly<Record<string, string>> = {
  "\u0660": "0",
  "\u0661": "1",
  "\u0662": "2",
  "\u0663": "3",
  "\u0664": "4",
  "\u0665": "5",
  "\u0666": "6",
  "\u0667": "7",
  "\u0668": "8",
  "\u0669": "9",
  "\u06F0": "0",
  "\u06F1": "1",
  "\u06F2": "2",
  "\u06F3": "3",
  "\u06F4": "4",
  "\u06F5": "5",
  "\u06F6": "6",
  "\u06F7": "7",
  "\u06F8": "8",
  "\u06F9": "9",
};
// Arabic letter forms that Urdu keyboards and Arabic keyboards write differently for the same letter.
const LETTERS: Readonly<Record<string, string>> = {
  "\u064A": "\u06CC", // Arabic yeh to Farsi yeh
  "\u0649": "\u06CC", // alef maksura to Farsi yeh
  "\u0643": "\u06A9", // Arabic kaf to keheh
  "\u06C1\u06D5": "\u06C1",
  "\u0629": "\u06C1", // teh marbuta to heh goal
  "\u061F": "?",
  "\u060C": ",",
  "\u06D4": ".",
};

function mapChars(input: string): string {
  let out = "";
  for (const ch of input) out += DIGITS[ch] ?? LETTERS[ch] ?? ch;
  return out;
}

export function detectScript(text: string): TextScript {
  let arabic = 0;
  let latin = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if (
      (c >= 0x0600 && c <= 0x06ff) ||
      (c >= 0x0750 && c <= 0x077f) ||
      (c >= 0xfb50 && c <= 0xfdff) ||
      (c >= 0xfe70 && c <= 0xfeff)
    ) {
      if (/\p{L}/u.test(ch)) arabic += 1;
    } else if (/\p{Script=Latin}/u.test(ch)) latin += 1;
  }
  const total = arabic + latin;
  if (total === 0) return "none";
  if (arabic / total >= 0.7) return "urdu_script";
  if (latin / total >= 0.7) return "latin";
  return "mixed";
}

export function normalizeText(input: string): NormalizedText {
  let t = input.normalize("NFKC");
  t = t.replace(INVISIBLE, "").replace(MARKS, "");
  t = mapChars(t);
  // Roman Urdu is stretched in chat ("pleaseeee", "haaaan"): three or more of the same letter become two. Digits are left alone ("1000").
  t = t.replace(/(\p{L})\1{2,}/gu, "$1$1");
  t = t.replace(/\s+/g, " ").trim();
  const truncated = t.length > MAX_MESSAGE_CHARS;
  if (truncated) t = Array.from(t).slice(0, MAX_MESSAGE_CHARS).join("");
  return { text: t, script: detectScript(t), truncated, changed: t !== input };
}
