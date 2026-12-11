// Light / dark theme for the workspace. The rest of the site is designed dark-only (hero imagery), so the
// chosen theme is applied only while the workspace is open and the site returns to dark when it closes.
// The choice is remembered per browser.
import { useEffect, useState } from "react";

export type ThemeChoice = "light" | "dark";

const STORAGE_KEY = "documind-theme";

function readChoice(): ThemeChoice {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved; // an old "system" choice falls back to dark
  } catch {
    /* storage unavailable (private mode, blocked): fall back to the default */
  }
  return "dark";
}

function apply(resolved: "light" | "dark") {
  const root = document.documentElement;
  root.dataset["theme"] = resolved;
  root.classList.toggle("dark", resolved === "dark");
  root.style.colorScheme = resolved;
}

function restoreSiteDefault() {
  const root = document.documentElement;
  delete root.dataset["theme"];
  root.classList.add("dark");
  root.style.colorScheme = "";
}

/** Use inside the workspace and usage pages: applies the saved Light/Dark theme. */
export function useWorkspaceTheme() {
  const [choice, setChoice] = useState<ThemeChoice>(() => (typeof window === "undefined" ? "dark" : readChoice()));
  const resolved = choice;

  useEffect(() => apply(resolved), [resolved]);
  useEffect(() => restoreSiteDefault, []); // leaving the workspace: back to the dark site design

  function choose(next: ThemeChoice) {
    setChoice(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* not persisted; still applies for this visit */
    }
  }

  return { choice, resolved, choose };
}
