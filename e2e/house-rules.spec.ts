import { expect, test } from "@playwright/test";

// ADR-0022 #146 — 村规: write one, edit it (a new version), make it public.
test("home → 村规 → write a rule (私人 v1) → edit (v2) → 改为公共", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "村规" }).click();
  await expect(page).toHaveURL(/\/rules$/);
  const list = page.getByRole("region", { name: "村规列表" });
  // Someone else's public rule is on everyone's page, theirs to edit.
  const sample = list.getByRole("listitem").filter({ hasText: "理智检定失败要描述幻觉" });
  await expect(sample).toContainText("CoC7 · v1 · 公共 · 别人写的");
  await expect(sample.getByRole("button", { name: "编辑" })).toHaveCount(0);

  await page.getByRole("button", { name: "写一条新村规" }).click();
  const form = page.getByRole("form", { name: "新村规" });
  // Nothing to the DM: refused, and the page says why.
  await form.getByLabel("名字").fill("不许 PVP");
  await form.getByLabel("克苏鲁的呼唤第 7 版").check();
  await form.getByRole("button", { name: "存下" }).click();
  await expect(form.getByRole("alert")).toHaveText("给 DM 的规则文字不能空着。");
  await form.getByLabel("给 DM 的规则文字").fill("调查员之间不动手；有冲突就在桌外说开。");
  await form.getByRole("button", { name: "存下" }).click();
  await expect(form).toBeHidden();

  const mine = list.getByRole("listitem").filter({ hasText: "不许 PVP" });
  await expect(mine).toContainText("CoC7 · v1 · 私人");
  await mine.getByText("规则文字").click();
  await expect(mine).toContainText("调查员之间不动手");

  await mine.getByRole("button", { name: "编辑" }).click();
  const edit = mine.getByRole("form", { name: "编辑「不许 PVP」" });
  await expect(edit.getByLabel("给 DM 的规则文字")).toHaveValue(/调查员之间不动手/);
  await edit.getByLabel("给 NPC 扮演者的（可空）").fill("NPC 也不挑拨调查员互相动手。");
  await edit.getByLabel("这次改了什么（可空）").fill("加了 NPC 那段");
  await edit.getByRole("button", { name: "存为新版本" }).click();
  await expect(mine).toContainText("CoC7 · v2 · 私人");

  await mine.getByRole("button", { name: "改为公共" }).click();
  await expect(mine).toContainText("CoC7 · v2 · 公共");
  await expect(mine.getByRole("button", { name: "改为私人" })).toBeVisible();

  // Nothing spills sideways (the phone project runs this too).
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll).toBeLessThanOrEqual(client);
});
