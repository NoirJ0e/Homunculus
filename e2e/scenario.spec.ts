import { expect, test } from "@playwright/test";
import { inTools } from "./tools.ts";

// ADR-0017 / #100 — a spoiler owner reads the whole scenario and its map.
test("spoiler: 查看全本 → truth, the map of conclusions and clues, what's found and lost", async ({
  page,
  isMobile,
}) => {
  await page.goto("/c/demo/s/main");
  await inTools(page, isMobile, () => page.getByRole("link", { name: "查看全本" }).click());
  await expect(page).toHaveURL(/\/c\/demo\/scenario$/);

  await expect(page.getByText("《雾港账本》")).toBeVisible();
  await expect(page.getByRole("region", { name: "真相" })).toContainText("教团在旧灯塔献祭");
  const map = page.getByRole("region", { name: "局面图" });
  await expect(map).toContainText("核心结论：失踪者是走私船的会计");
  await expect(map).toContainText("已发现 1/4");
  await expect(map).toContainText("码头上被撕下的工牌 ✓");
  await expect(map).toContainText("通向");
  await expect(page.getByRole("region", { name: "地点" })).toContainText(
    "恐怖时刻：灯塔里一排空着的铁笼",
  );

  // Nothing spills sideways on a phone.
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll).toBeLessThanOrEqual(client);
});
