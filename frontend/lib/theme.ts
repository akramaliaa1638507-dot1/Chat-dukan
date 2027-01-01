/** Light, Dark or Auto (phase 287). Kept in this browser only. Auto is light from 07:00 to 19:00 by the device clock. */
export const THEME_CHOICES = ["light", "dark", "auto"] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];
export const THEME_KEY = "cd-theme";
export const THEME_EVENT = "cd-theme-change";

// `public/theme.js` applies the choice; it is loaded by the root layout before the page is painted.

export function readThemeChoice(): ThemeChoice {
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    return THEME_CHOICES.find((c) => c === saved) ?? "light";
  } catch {
    return "light";
  }
}

export function saveThemeChoice(choice: ThemeChoice): void {
  try {
    window.localStorage.setItem(THEME_KEY, choice);
  } catch {
    // Storage may be blocked; the choice is then not kept.
  }
  window.dispatchEvent(new Event(THEME_EVENT));
}
