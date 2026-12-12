import type { Page } from "@playwright/test";

/**
 * Run `fn` where the table's tools are reachable: inline on desktop; on a phone
 * they live in the 菜单 drawer (#77), so open it first and close it after —
 * with Esc, which is harmless if `fn` navigated away and the drawer is gone.
 */
export async function inTools(page: Page, isMobile: boolean, fn: () => Promise<void>) {
  if (isMobile) await page.getByRole("button", { name: "菜单" }).click();
  await fn();
  if (isMobile) await page.keyboard.press("Escape");
}
