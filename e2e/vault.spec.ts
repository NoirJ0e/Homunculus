import { expect, test } from "@playwright/test";

// ADR-0016 / #86 — a card made from the home page, in no campaign, kept in the vault.
test("home: 开一张卡 → CoC7 → roll + chat → 存入卡库 → back home, the card in 我的卡", async ({
  page,
}) => {
  await page.goto("/");
  const mine = page.getByRole("region", { name: "我的卡" });
  await expect(mine).toContainText("卡库还是空的");

  await page.getByRole("button", { name: "开一张卡" }).click();
  const systems = page.getByRole("group", { name: "选规则系统" });
  await expect(systems.getByRole("button", { name: /龙与地下城/ })).toBeDisabled();
  await systems.getByRole("button", { name: "克苏鲁的呼唤 7 版" }).click();

  await expect(page).toHaveURL(/\/c\/vault\/s\/card-v\d+$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("开一张卡");
  const panel = page.getByRole("region", { name: "角色卡草稿" });
  const save = panel.getByRole("button", { name: "存入卡库" });
  await expect(save).toBeDisabled();
  await expect(page.getByRole("list", { name: "消息" })).toContainText("这张卡不属于任何团");

  await panel.getByRole("button", { name: "掷属性（还剩 3 次）" }).click();
  await panel.getByRole("button", { name: "选第 1 版" }).click();
  await page.getByLabel("你的行动").fill("林默，一个落魄的记者");
  await page.getByRole("button", { name: "发送" }).click();
  await expect(save).toBeEnabled();
  await save.click();

  // Home again: the card is in the vault, folding open to the whole sheet.
  await expect(page).toHaveURL(/\/c\/lobby\/s\/main$/);
  await expect(mine).toContainText("林默，一");
  await expect(mine).toContainText("记者");
  await mine.getByText("林默，一").click();
  await expect(mine).toContainText("侦查 60");
  await expect(mine).toContainText("幸运");
});
