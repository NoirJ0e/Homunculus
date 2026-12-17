import { expect, test, type Page } from "@playwright/test";

// #76–#78 — the phone layout: nothing spills sideways, the input row stays on
// screen, and the drawer opens and closes. (The card draft folding is checked
// in the card-room flow, which owns that room's state.)
test.skip(({ isMobile }) => !isMobile, "phone layout only");

async function fitsTheScreen(page: Page, input = true) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll).toBeLessThanOrEqual(client);
  if (input) await expect(page.getByLabel("你的行动")).toBeInViewport();
}

test("phone: home, the shelf, 自己聊一本 and table fit the screen; the drawer opens and closes", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "开一张卡" })).toBeInViewport();
  await expect(page.getByRole("link", { name: "开一场新团" })).toBeInViewport();
  await page.getByRole("button", { name: "开一张卡" }).click();
  await fitsTheScreen(page, false); // home has no chat input

  await page.goto("/new");
  await expect(page.getByRole("region", { name: "书架" })).toContainText("雾港账本");
  await fitsTheScreen(page, false);

  await page.goto("/write");
  await fitsTheScreen(page);

  await page.goto("/c/demo/s/main");
  await expect(page.getByRole("list", { name: "消息" })).toContainText("雾从矿坑口");
  await fitsTheScreen(page);
  // The table's tools are behind 菜单, not on the page.
  await expect(page.getByRole("list", { name: "名单" })).toBeHidden();
  await page.getByRole("button", { name: "菜单" }).click();
  await expect(page.getByRole("list", { name: "名单" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "菜单" })).toBeHidden();
  // A turn makes the fake DM call a check: the check card's buttons are on
  // screen together with the input row.
  await page.getByLabel("你的行动").fill("我举起火把往里走");
  await page.getByRole("button", { name: "行动" }).click();
  const card = page.getByRole("region", { name: "检定" });
  await expect(card.getByRole("button", { name: "掷骰" })).toBeInViewport();
  await expect(page.getByRole("button", { name: "过" })).toBeInViewport();
});
