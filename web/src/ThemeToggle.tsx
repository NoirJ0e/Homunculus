import { useState } from "react";
import { readThemePref, setThemePref, type ThemePref } from "./theme.ts";

/** 跟随系统 / 亮 / 暗 — a native select: small, keyboard- and touch-friendly. */
export function ThemeToggle() {
  const [pref, setPref] = useState<ThemePref>(readThemePref);
  return (
    <select
      aria-label="主题"
      value={pref}
      onChange={(e) => {
        const next = e.target.value as ThemePref;
        setThemePref(next);
        setPref(next);
      }}
      className="rounded border border-line bg-sunken px-1 py-1 text-xs text-muted"
    >
      <option value="system">跟随系统</option>
      <option value="light">亮色</option>
      <option value="dark">暗色</option>
    </select>
  );
}
