import { expect, test } from "@playwright/test";

test("scene page: DM narration streams in, a typed turn reaches the table", async ({ page }) => {
  await page.goto("/c/demo/s/main");
  const log = page.getByRole("list", { name: "消息" });

  await expect(log).toContainText("雾从矿坑口漫出来");
  await expect(page.getByRole("status")).toHaveText("轮到你了");

  await page.getByLabel("你的行动").fill("我举起火把往里走");
  await page.getByRole("button", { name: "行动" }).click();

  // Echoed as my post, then answered by the (fake) DM — the turn crossed
  // POST → inbox → engine loop → substrate → SSE.
  await expect(log).toContainText("玩家我举起火把往里走");
  await expect(log).toContainText("你说「我举起火把往里走」");

  // Refresh replays the history.
  await page.reload();
  await expect(log).toContainText("你说「我举起火把往里走」");
});
