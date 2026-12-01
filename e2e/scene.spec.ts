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

  // The DM called a check → a roll card; rolling with advantage resolves it.
  const card = page.getByRole("region", { name: "检定" });
  await expect(card).toContainText("侦查");
  await card.getByRole("button", { name: "优势" }).click();
  await expect(log).toContainText("侦查 42/60 → 成功（假骰，优势）");
  await expect(log).toContainText("受惊的野猫");
  await expect(card).toBeHidden();

  // A free roll, not tied to any check.
  await page.getByLabel("掷骰表达式").fill("2d6");
  await page.getByRole("button", { name: "掷", exact: true }).click();
  await expect(log).toContainText("2d6 → 7（假骰）");

  // Refresh replays the history.
  await page.reload();
  await expect(log).toContainText("你说「我举起火把往里走」");
});

test("lobby: lists campaigns; chatting with the concierge lands on the new campaign", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "战役" })).toContainText("雾中矿坑");
  await page.getByLabel("你的行动").fill("想跑一个矿坑探险团");
  await page.getByRole("button", { name: "发送" }).click();
  await expect(page).toHaveURL(/\/c\/demo\/s\/main$/);

  // Back in the lobby, the history is there but the navigation is not replayed.
  await page.goto("/");
  await expect(page.getByRole("list", { name: "消息" })).toContainText("团建好了");
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/$/);
});
