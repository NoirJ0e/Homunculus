import { expect, test } from "@playwright/test";
import { inTools } from "./tools.ts";

// ADR-0020 #136 — a campaign starts from a book on the shelf.
// ADR-0022 #147 — with the 村规 ticked there; the owner can change them until 开场.
// #148 — the ones the book recommends come ticked.
test("home: three ways in; 开一场新团 → 书架 → 用这本开团 (+村规) → the campaign", async ({
  page,
  isMobile,
}) => {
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

  // #148 — the book recommends a 村规: the shelf names it.
  await expect(shelf).toContainText("推荐村规：「理智检定失败要描述幻觉」");

  // 「用这本开团」 unfolds the 村规 for the book's system, the recommended one
  // already ticked (and marked); the player may untick it — here they keep it.
  await shelf.getByRole("button", { name: "用这本开团" }).click();
  const open = shelf.getByRole("group", { name: "用《雾港账本》开团" });
  const recommended = open.getByLabel("理智检定失败要描述幻觉");
  await expect(recommended).toBeChecked();
  await expect(open).toContainText("书推荐");
  await recommended.uncheck();
  await expect(recommended).not.toBeChecked();
  await recommended.check();
  await open.getByRole("button", { name: "开团" }).click();
  await expect(page).toHaveURL(/\/c\/fresh\/s\/main$/);

  await inTools(page, isMobile, async () => {
    const rules = page.getByRole("group", { name: "村规" });
    const enabled = rules.getByRole("list", { name: "本团村规" });
    await expect(enabled).toContainText("理智检定失败要描述幻觉v1");
    // Before 开场 the owner can still change them: untick it, and none are left.
    await rules.getByRole("button", { name: "改村规" }).click();
    const edit = rules.getByRole("form", { name: "改村规" });
    await expect(edit.getByLabel("理智检定失败要描述幻觉")).toBeChecked();
    await edit.getByLabel("理智检定失败要描述幻觉").uncheck();
    await edit.getByRole("button", { name: "存下" }).click();
    await expect(rules).toContainText("没启用");
    await expect(enabled).toBeHidden();
    await rules.getByRole("button", { name: "改村规" }).click();
    await rules.getByLabel("理智检定失败要描述幻觉").check();
    await rules.getByRole("button", { name: "存下" }).click();
    await expect(enabled).toContainText("理智检定失败要描述幻觉v1");
  });

  // Nothing spills sideways (the phone project runs this too).
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll).toBeLessThanOrEqual(client);
});
