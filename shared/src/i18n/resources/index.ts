import { en } from "./en.js";
import { ur } from "./ur.js";

export type { Translations } from "./en.js";

/** One entry per language with uiStatus "complete" in the language registry. */
export const resources = {
  en: { common: en },
  ur: { common: ur },
};
