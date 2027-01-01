/** Light, Dark or Auto (phase 287). Kept in this browser only. Auto is light from 07:00 to 19:00 by the device clock. */
export const THEME_CHOICES = ["light", "dark", "auto"] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];
export const THEME_KEY = "cd-theme";
export const THEME_EVENT = "cd-theme-change";

/**
 * Runs in <head> before the page is painted, so there is no white flash. Without a saved choice the app stays light.
 * It re-checks every minute (Auto), and when another tab or the picker changes the choice.
 */
export const THEME_SCRIPT = `(function(){
function apply(){var c=null;try{c=localStorage.getItem("${THEME_KEY}")}catch(e){}
var h=new Date().getHours();var dark=c==="dark"||(c==="auto"&&(h<7||h>=19));
document.documentElement.setAttribute("data-theme",dark?"dark":"light")}
apply();setInterval(apply,60000);
window.addEventListener("storage",apply);window.addEventListener("${THEME_EVENT}",apply);
})();`;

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
