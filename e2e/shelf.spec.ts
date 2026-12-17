import { expect, test } from "@playwright/test";

// ADR-0020 #136 — a campaign starts from a book on the shelf.
test("home: three ways in; 开一场新团 → 书架 → 用这本开团 → the campaign", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("region", { name: "我在跑的团" })).toContainText("雾中矿坑");
  await expect(page.getByRole("button", { name: "开一张卡" })).toBeVisible();

  await page.getByRole("link", { name: "开一场新团" }).click();
  await expect(page).toHaveURL(/\/new$/);
  const shelf = page.getByRole("region", { name: "书架" });
  await expect(shelf).toContainText("《雾港账本》");
  await expect(shelf).toContainText("CoC7 · v2 · 我的");
  await expect(page.getByRole("link", { name: "自己聊一本" })).toBeVisible();
  // #137 — a book that failed to be written waits here with a way to retry.
  const writing = page.getByRole("region", { name: "正在写的本" });
  await expect(writing).toContainText("灯塔守夜人的日记");
  await expect(writing.getByRole("button", { name: "重新写" })).toBeVisible();
  await expect(writing.getByRole("button", { name: "改用快速" })).toBeVisible();

  await shelf.getByRole("button", { name: "用这本开团" }).click();
  await expect(page).toHaveURL(/\/c\/demo\/s\/main$/);
});
