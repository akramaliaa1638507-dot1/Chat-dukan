import * as SecureStore from "expo-secure-store";
import { colorScheme } from "nativewind";
import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";

/** Light, Dark or Auto (phase 300), kept on this phone. Auto is light from 07:00 to 19:00, as on the website. */
export const THEME_CHOICES = ["light", "dark", "auto"] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];
const KEY = "cd-theme";

let choice: ThemeChoice = "light";
let picked = false;
const listeners = new Set<() => void>();

function apply() {
  const hour = new Date().getHours();
  colorScheme.set(choice === "auto" ? (hour >= 7 && hour < 19 ? "light" : "dark") : choice);
}

function set(next: ThemeChoice) {
  choice = next;
  apply();
  listeners.forEach((l) => l());
}

export function chooseTheme(next: ThemeChoice) {
  picked = true;
  set(next);
  SecureStore.setItemAsync(KEY, next).catch(() => undefined);
}

export function useThemeChoice(): ThemeChoice {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => choice,
  );
}

/** Used once, in the root layout: reads the saved choice and keeps Auto up to date. */
export function useThemeStart() {
  useEffect(() => {
    apply();
    SecureStore.getItemAsync(KEY)
      .then((saved) => {
        const found = THEME_CHOICES.find((c) => c === saved);
        if (found && !picked) set(found);
      })
      .catch(() => undefined);
    const timer = setInterval(apply, 60_000);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") apply();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, []);
}
