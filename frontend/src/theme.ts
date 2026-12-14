import { useSyncExternalStore } from "react";

import { smoothly } from "./smooth";

/**
 * Light or dark. The device's own setting until somebody picks one here;
 * after that their pick, kept in this browser. The colours themselves are in
 * index.css, under `.dark`.
 */

const KEY = "outreach.theme";
const device = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();

function picked(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

const isDark = () => document.documentElement.classList.contains("dark");

function apply() {
  const choice = picked();
  document.documentElement.classList.toggle("dark", choice ? choice === "dark" : device.matches);
  listeners.forEach((l) => l());
}

apply();
device.addEventListener("change", apply);
// Picked in another tab.
window.addEventListener("storage", (e) => e.key === KEY && apply());

function turn() {
  try {
    localStorage.setItem(KEY, isDark() ? "light" : "dark");
    apply();
  } catch {
    // Not kept, but it still changes for now.
    document.documentElement.classList.toggle("dark");
    listeners.forEach((l) => l());
  }
}

/** Dark or not, and the change to the other. */
export function useDark(): [boolean, () => void] {
  const dark = useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, isDark);
  return [dark, () => smoothly("theme", turn)];
}
