import { expect, test } from "@playwright/test";
import { inTools } from "./tools.ts";

test("scene page: DM narration streams in, a typed turn reaches the table", async ({
  page,
  isMobile,
}) => {
  await page.goto("/c/demo/s/main");
  const log = page.getByRole("list", { name: "消息" });
  // The header names the campaign by its title, not its id.
  await expect(page.getByRole("heading", { level: 1 })).toContainText("雾中矿坑 / main");

  await expect(log).toContainText("雾从矿坑口漫出来");
  await expect(page.getByRole("status")).toHaveText("轮到你了");
  // The open gate: a seat still needs its card, so 开场 is not offered yet.
  await inTools(page, isMobile, async () => {
    await expect(page.getByRole("list", { name: "名单" })).toContainText("待审卡");
    // ADR-0017 — the scenario's prep, title only.
    await expect(page.getByLabel("团本")).toContainText("《雾港账本》已就绪");
    await expect(page.getByRole("button", { name: "开场" })).toBeDisabled();
  });

  await page.getByLabel("你的行动").fill("我举起火把往里走");
  await page.getByRole("button", { name: "行动" }).click();

  // Echoed as my post, then answered by the (fake) DM — the turn crossed
  // POST → inbox → engine loop → substrate → SSE.
  await expect(log).toContainText("玩家我举起火把往里走");
  await expect(log).toContainText("你说「我举起火把往里走」");

  // The DM called a check → a dice tray in the check card's place, in the
  // table's system's words (#133): a CoC table offers 奖励骰 / 惩罚骰, never
  // D&D's 优势 / 劣势. #150 — the dice it takes are picked already (1D100);
  // declaring a bonus die picks one D10 more; one press rolls.
  const card = page.getByRole("region", { name: "检定" });
  await expect(card).toContainText("检定：侦查");
  await expect(card.getByRole("button", { name: "惩罚骰" })).toBeVisible();
  await expect(card.getByRole("button", { name: "优势" })).toHaveCount(0);
  await expect(card.getByLabel("将要掷")).toHaveText("1D100");
  await card.getByRole("button", { name: "奖励骰" }).click();
  await expect(card.getByLabel("将要掷")).toHaveText("1D100+1D10");
  // Picked wrong → the roll greys out and says what it takes.
  await card.getByRole("button", { name: "d20" }).click();
  await expect(card.getByRole("button", { name: "掷骰" })).toBeDisabled();
  await expect(card).toContainText("选错骰子了：这次要掷 1D100+1D10");
  await card.getByRole("button", { name: "少一颗 d20" }).click();
  await card.getByRole("button", { name: "掷骰" }).click();
  // #149 — the dice tumble in (the engine's faces; the bonus die not kept is
  // greyed), then the verdict shows.
  await expect(log.getByRole("img", { name: "d10：60（不取）" })).toBeVisible();
  await expect(log).toContainText("侦查 42/60 → 成功（假骰，奖励骰）");
  await expect(log).toContainText("受惊的野猫");
  await expect(card).toBeHidden();

  // #145 — a check that needs criticals in a row says so on the card.
  await page.getByLabel("你的行动").fill("我逼问他到底知道什么");
  await page.getByRole("button", { name: "行动" }).click();
  await expect(card).toContainText("检定：说服（需要连续 3 次大成功）");
  await card.getByRole("button", { name: "掷骰" }).click();
  await expect(log).toContainText("说服 ×3 → 1 / 42 → 失败");
  await expect(card).toBeHidden();

  // #150 — plain dice the DM asks for (a 理智损失): the tray holds them already.
  // With 「自动选好骰子」 off the player picks them; until then it can't roll.
  await page.getByLabel("你的行动").fill("我凑近看那具尸体");
  await page.getByRole("button", { name: "行动" }).click();
  await expect(card).toContainText("掷骰：理智损失");
  await expect(card.getByLabel("将要掷")).toHaveText("1D4");
  await card.getByLabel("自动选好骰子").uncheck();
  await expect(card.getByLabel("将要掷")).toHaveText("1D4"); // what's picked stays
  await card.getByRole("button", { name: "少一颗 d4" }).click();
  await expect(card.getByRole("button", { name: "掷骰" })).toBeDisabled();
  await card.getByRole("button", { name: "d4" }).click();
  await card.getByRole("button", { name: "掷骰" }).click();
  await expect(log.getByRole("img", { name: "d4：3" })).toBeVisible();
  await expect(log).toContainText("理智损失：(1D4) ＞ 3（假骰）");
  await expect(log).toContainText("扣掉 3 点理智");
  await card.page().evaluate(() => localStorage.removeItem("homunculus.autoPick"));

  // ADR-0022 #140 — 「暂存的大成功」: the table enabled it and the player holds
  // one. A miss one step would lift waits on them; using it, the result is the
  // upgrade and the stash is spent.
  const held = (who: string) =>
    page.getByRole("list", { name: "角色资源" }).getByRole("listitem").filter({ hasText: who });
  await inTools(page, isMobile, async () => {
    await expect(held("玩家")).toContainText("暂存的大成功 1/1");
    await expect(held("老赵")).toContainText("暂存的大成功 0/1");
  });
  await page.getByLabel("你的行动").fill("我去翻找旧报纸");
  await page.getByRole("button", { name: "行动" }).click();
  await expect(card).toContainText("检定：图书馆使用");
  await card.getByRole("button", { name: "掷骰" }).click();
  await expect(log).toContainText("CC<=60 → 70 → 失败（图书馆使用，假骰）");
  await expect(card).toContainText("村规「暂存的大成功」");
  await expect(card.getByRole("button")).toHaveText(["用掉它：失败 → 成功", "不用"]);
  await expect(log).not.toContainText("一无所获"); // the DM hasn't heard it yet
  await card.getByRole("button", { name: "用掉它：失败 → 成功" }).click();
  await expect(log).toContainText("用掉暂存的大成功：失败 → 成功");
  await expect(log).toContainText("找到了那篇报道");
  await expect(card).toBeHidden();
  await inTools(page, isMobile, async () => {
    await expect(held("玩家")).toContainText("暂存的大成功 0/1");
  });

  // 场外 is a toggle: on → the hint shows and the one submit button sends the
  // line OOC (shown, never handed to the DM); off → back to in-character turns.
  const ooc = page.getByRole("button", { name: "场外" });
  await ooc.click();
  await expect(ooc).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("场外模式：不会交给 DM")).toBeVisible();
  await page.getByLabel("你的行动").fill("我去倒杯水");
  await page.getByRole("button", { name: "发送" }).click();
  await expect(log).toContainText("[场外]我去倒杯水");
  await expect(log).not.toContainText("你说「我去倒杯水」");
  await ooc.click();
  await expect(ooc).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("button", { name: "行动" })).toBeVisible();

  // A free roll, not tied to any check (#149: picked on the dice tray, with a
  // modifier; or written out).
  await inTools(page, isMobile, async () => {
    await page.getByText("骰盘", { exact: true }).click();
    const tray = page.getByRole("group", { name: "骰盘" });
    await tray.getByRole("button", { name: "d6", exact: true }).click();
    await tray.getByRole("button", { name: "d6", exact: true }).click();
    await tray.getByRole("button", { name: "修正值加一" }).click();
    await expect(tray.getByLabel("将要掷")).toHaveText("2D6+1");
    await tray.getByRole("button", { name: "掷骰盘" }).click();
  });
  await expect(log).toContainText("2D6+1 → 7（假骰）");
  await expect(log.getByRole("img", { name: "d6：4" }).last()).toBeVisible();
  await inTools(page, isMobile, async () => {
    const tray = page.getByRole("group", { name: "骰盘" });
    if (!(await tray.isVisible())) await page.getByText("骰盘", { exact: true }).click();
    await tray.getByLabel("掷骰表达式").fill("2d6");
    await tray.getByRole("button", { name: "掷", exact: true }).click();
  });
  await expect(log).toContainText("2d6 → 7（假骰）");

  // @ completes from the roster's AI teammates; the named one answers.
  await page.getByLabel("你的行动").fill("@老");
  await page.getByRole("list", { name: "提及" }).getByRole("button", { name: "@老赵" }).click();
  await expect(page.getByLabel("你的行动")).toHaveValue("@老赵 ");
  await page.keyboard.type("你看到什么了？"); // typing continues after the mention
  await expect(page.getByLabel("你的行动")).toHaveValue("@老赵 你看到什么了？");
  await page.getByRole("button", { name: "行动" }).click();
  await expect(log).toContainText("老赵：我在，看见了。");

  // Scenes: each is its own URL + stream; switching shows only that scene's record.
  await inTools(page, isMobile, () =>
    page.getByRole("navigation", { name: "场景" }).getByRole("link", { name: "cellar" }).click(),
  );
  await expect(page).toHaveURL(/\/c\/demo\/s\/cellar$/);
  await expect(log).toContainText("地窖里只有滴水声");
  await expect(log).not.toContainText("雾从矿坑口");
  await inTools(page, isMobile, () =>
    page.getByRole("navigation", { name: "场景" }).getByRole("link", { name: "main" }).click(),
  );
  await expect(page).toHaveURL(/\/c\/demo\/s\/main$/);

  // Refresh replays the history.
  await page.reload();
  await expect(log).toContainText("你说「我举起火把往里走」");
});

test("#116 a room the player is not in says so instead of connecting forever", async ({ page }) => {
  await page.goto("/c/demo/s/locked");
  await expect(page.getByText("你不在这个房间里。")).toBeVisible();
  await expect(page.getByText("连接中…")).toBeHidden();
  await page.getByRole("link", { name: "回首页" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("自己聊一本: the writing assistant writes a book → 写好了 → 立刻用它开团", async ({
  page,
}) => {
  // Home → 开一场新团 → 自己聊一本 (ADR-0020 #137).
  await page.goto("/");
  await page.getByRole("link", { name: "开一场新团" }).click();
  await page.getByRole("link", { name: "自己聊一本" }).click();
  await expect(page).toHaveURL(/\/write$/);
  await page.getByLabel("你的行动").fill("想跑一个雾港里的会计失踪案");
  await page.getByRole("button", { name: "发送" }).click();

  // Written: on the shelf, then two ways on.
  await expect(page).toHaveURL(/\/written\/s1$/);
  const done = page.getByRole("region", { name: "写好的本" });
  await expect(done).toContainText("《雾港账本》");
  await expect(done.getByRole("link", { name: "去书架看看" })).toHaveAttribute("href", "/new");
  // #148 — the 村规 the book recommends come ticked here too; untick it.
  const rule = done.getByLabel("理智检定失败要描述幻觉");
  await expect(rule).toBeChecked();
  await rule.uncheck();
  await done.getByRole("button", { name: "立刻用它开团" }).click();
  // A fresh campaign (no 村规: its owner can add them on the table panel).
  await expect(page).toHaveURL(/\/c\/fresh\/s\/main$/);

  // Back on the writing page, the history is there but the navigation is not replayed.
  await page.goto("/write");
  await expect(page.getByRole("list", { name: "消息" })).toContainText("写好了");
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/write$/);
});

test("card room: 开卡 → roll my own characteristics → chat → live draft → 提交审卡 → 关闭 back to the table", async ({
  page,
  isMobile,
}) => {
  await page.goto("/c/demo/s/main");
  await inTools(page, isMobile, () => page.getByRole("button", { name: "开卡" }).click());
  await expect(page).toHaveURL(/\/c\/demo\/s\/card-player$/);
  const panel = page.getByRole("region", { name: "角色卡草稿" });
  const log = page.getByRole("list", { name: "消息" });
  await expect(panel.getByRole("button", { name: "提交审卡" })).toBeDisabled();
  await expect(panel).toContainText("还差：人设、属性、技能");

  // The dice are mine (#84): two rolls side by side, pick the second.
  await panel.getByRole("button", { name: "掷属性（还剩 3 次）" }).click();
  await expect(log).toContainText("🎲 第 1 版");
  await panel.getByRole("button", { name: "掷属性（还剩 2 次）" }).click();
  const versions = panel.getByRole("list", { name: "掷出的属性" });
  await expect(versions.getByRole("listitem")).toHaveCount(2);
  await panel.getByRole("button", { name: "选第 2 版" }).click();
  await expect(log).toContainText("属性落定");
  await expect(panel.getByRole("button", { name: /掷属性/ })).toHaveCount(0);
  await expect(panel).toContainText("还差：人设、技能");

  await page.getByLabel("你的行动").fill("林默，一个落魄的记者");
  await page.getByRole("button", { name: "发送" }).click();
  await expect(panel).toContainText("林默，一");
  await expect(panel).toContainText("记者");
  await expect(panel).toContainText("侦查 60");
  // The assistant's Markdown renders: bold edged by 「」 and a table.
  await expect(log.locator("strong", { hasText: "「林默，一」" })).toBeVisible();
  await expect(log.getByRole("table")).toContainText("侦查");
  if (isMobile) {
    // On a phone the draft folds under its name; the controls stay out.
    await expect(panel.getByText("侦查 60", { exact: false })).toBeHidden();
    await panel.getByText("展开草稿").click();
    await expect(panel.getByText("侦查 60", { exact: false })).toBeVisible();
  }

  await panel.getByRole("button", { name: "提交审卡" }).click();
  await expect(page.getByRole("list", { name: "消息" })).toContainText("✅ 审卡通过。");

  // A refresh keeps the draft (replayed from the room's history).
  await page.reload();
  await expect(panel).toContainText("林默，一");

  // #89 — a card that passed at a campaign is in the player's vault too.
  await page.goto("/");
  await expect(page.getByRole("region", { name: "我的卡" })).toContainText("林默，一");
  await page.goto("/c/demo/s/card-player");

  await panel.getByRole("button", { name: "关闭" }).click();
  await expect(page).toHaveURL(/\/c\/demo\/s\/main$/);

  // Back at the table: every seat passed → the owner can open the game.
  await inTools(page, isMobile, async () => {
    await expect(page.getByRole("list", { name: "名单" })).toContainText("已过审");
    // ADR-0022 #147 — the table's 村规, for everyone; the owner's to change until 开场.
    const rules = page.getByRole("group", { name: "村规" });
    await expect(rules.getByRole("list", { name: "本团村规" })).toContainText(
      "理智检定失败要描述幻觉v1",
    );
    await expect(rules.getByRole("button", { name: "改村规" })).toBeVisible();
    // #159 — the owner's own AI teammates: the one from 《鬼屋》 first, labelled; bring her back.
    const mine = page.getByRole("list", { name: "你的 AI 队友" });
    await expect(mine.getByRole("listitem").first()).toContainText("白秋医生");
    await expect(page.getByLabel("和白秋上次")).toHaveText("《鬼屋》· 3 天前");
    await mine.getByRole("listitem").first().getByRole("button", { name: "带上" }).click();
    await expect(page.getByRole("list", { name: "名单" })).toContainText("白秋");
    await expect(mine).not.toContainText("白秋");
    await page.getByRole("button", { name: "开场" }).click();
    await expect(page.getByText("已开场")).toBeVisible();
    // Locked: still listed (unfold the panel, which folds once open), no longer changeable.
    await page.locator("summary", { hasText: "战役" }).click();
    await expect(rules.getByRole("list", { name: "本团村规" })).toBeVisible();
    await expect(rules.getByRole("button", { name: "改村规" })).toHaveCount(0);
    // #157 — once open, the roster shows the engine's 体力.
    await expect(page.getByLabel("老赵的体力")).toHaveText("体力 4/12 重伤");
    // #155 — once open, the owner may look at what the NPCs remember: folded until asked.
    const memories = page.getByRole("list", { name: "NPC 的回忆" });
    await expect(memories).toBeHidden();
    await page.locator("summary", { hasText: "NPC 的回忆" }).click();
    await expect(memories).toContainText("老赵");
    await expect(memories).toContainText("我相信管家那晚不在家。（码头老板说的，五成）");
    await memories.locator("summary", { hasText: "管家那晚不在家" }).click();
    await expect(memories).toContainText("#3 地下城主：码头老板说管家那晚不在家。");
  });

  // A runner failure is shown, not swallowed.
  await page.getByLabel("你的行动").fill("我把炸药扔进去");
  await page.getByRole("button", { name: "行动" }).click();
  await expect(page.getByRole("alert")).toContainText("假 DM 故意炸了");

  // Pause for tonight.
  await inTools(page, isMobile, async () => {
    await page.getByRole("button", { name: "暂停" }).click();
    await expect(page.getByText("已暂停", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "暂停" })).toBeHidden();
  });
});
