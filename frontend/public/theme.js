/* global window, document, localStorage, setInterval */
// Phase 287: sets data-theme before the page is painted, so there is no white flash. Without a saved choice the app stays light.
// "auto" is light from 07:00 to 19:00 by the device clock. The key and the event name match frontend/lib/theme.ts.
(function () {
  function apply() {
    let choice = null;
    try {
      choice = localStorage.getItem("cd-theme");
    } catch {
      // Storage is blocked: stay light.
    }
    const hour = new Date().getHours();
    const dark = choice === "dark" || (choice === "auto" && (hour < 7 || hour >= 19));
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  }
  apply();
  setInterval(apply, 60000);
  window.addEventListener("storage", apply);
  window.addEventListener("cd-theme-change", apply);
})();
