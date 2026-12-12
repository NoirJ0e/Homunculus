import { expect, test, type Page } from "@playwright/test";
import { inTools } from "./tools.ts";

// #74 — tokens are wired: the theme actually changes rendered colours, follows
// the system by default, and a manual pick survives a reload.
async function colours(page: Page) {
  const dmName = page
    .getByRole("list", { name: "消息" })
    .locator("li")
    .first()
    .locator("span")
    .first();
  await expect(dmName).toBeVisible();
  return {
    page: await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
    dm: await dmName.evaluate((el) => getComputedStyle(el).color),
  };
}

test("theme: follows the system, a manual pick overrides it and persists", async ({
  page,
  isMobile,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/c/demo/s/main");
  const light = await colours(page);

  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const dark = await colours(page);
  expect(dark.page).not.toBe(light.page);
  expect(dark.dm).not.toBe(light.dm);

  // System says dark; the player picks light → light colours, kept on reload.
  await inTools(page, isMobile, async () => {
    await page.getByLabel("主题").selectOption("light");
  });
  expect(await colours(page)).toEqual(light);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await inTools(page, isMobile, () => expect(page.getByLabel("主题")).toHaveValue("light"));
  expect(await colours(page)).toEqual(light);

  // Back to following the system (still dark).
  await inTools(page, isMobile, async () => {
    await page.getByLabel("主题").selectOption("system");
  });
  expect(await colours(page)).toEqual(dark);
});
