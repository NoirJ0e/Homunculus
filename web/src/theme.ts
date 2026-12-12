/**
 * Theme preference (#74): follow the system (default), or a fixed light / dark.
 * The pref lives in this browser only; storage may be unavailable (private
 * mode, blocked site data), so every access is guarded and falls back to
 * "system". The boot script in index.html applies the same rule before first
 * paint — keep the two in step (storage key, attribute, theme-color values).
 */
export type ThemePref = "system" | "light" | "dark";

const KEY = "homunculus.theme";
const THEME_COLOR = { light: "#fafaf9", dark: "#0c0a09" } as const;
const darkQuery = () => matchMedia("(prefers-color-scheme: dark)");

export function readThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

function apply(pref: ThemePref): void {
  const theme = pref === "system" ? (darkQuery().matches ? "dark" : "light") : pref;
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[theme]);
}

export function setThemePref(pref: ThemePref): void {
  try {
    if (pref === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    // Not persisted; still applied for this page.
  }
  apply(pref);
}

/** While following the system, track its changes live. */
darkQuery().addEventListener("change", () => {
  if (readThemePref() === "system") apply("system");
});
