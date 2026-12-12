import { useSyncExternalStore } from "react";

// Tailwind's `md` breakpoint: below it is the phone layout (#76).
const query = () => matchMedia("(min-width: 48rem)");

/** Whether the viewport is at least `md` wide — re-renders when it crosses. */
export function useIsDesktop(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const q = query();
      q.addEventListener("change", onChange);
      return () => q.removeEventListener("change", onChange);
    },
    () => query().matches,
  );
}
