/**
 * Fixed texts and the language choice of a reply (phase 28A). The fixed text is the safe fallback of docs/02 section 14: "the shop will
 * reply shortly". It carries no price, no promise and no customer text, so it is safe to send whenever the AI cannot be trusted.
 */
export type ReplyLanguage = "ur_script" | "roman_ur" | "en";

/** The language the reply is written in, from the `language` of the extraction (advisory). Mixed text is answered in Roman Urdu; anything else in English. */
export function replyLanguageOf(language: string | null | undefined): ReplyLanguage {
  if (language === "ur_script") return "ur_script";
  if (language === "roman_ur" || language === "mixed") return "roman_ur";
  return "en";
}

export const FALLBACK_TEXT: Readonly<Record<ReplyLanguage, string>> = Object.freeze({
  en: "Thank you for your message. The shop will reply to you shortly.",
  roman_ur: "Aap ke paighaam ka shukriya. Dukaan jald aap ko jawab degi.",
  ur_script: "آپ کے پیغام کا شکریہ۔ دکان جلد آپ کو جواب دے گی۔",
});

export function fixedText(language: ReplyLanguage): string {
  return FALLBACK_TEXT[language];
}
