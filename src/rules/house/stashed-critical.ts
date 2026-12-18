import { z } from "zod";
import type { MechanicalHouseRule } from "./types.js";

/**
 * stashed-critical.ts — 「暂存的大成功」 (ADR-0022 #140), the first 机制村规.
 *
 * A critical that lands on nothing (a dead end: nothing more there to give)
 * is kept instead: the DM grants the roller one (`grant_stashed_critical`),
 * at most one per character, this campaign only. Later, once a roll of theirs
 * is made and could go one step higher, they may spend it: the result moves
 * one rung up the system's ladder (CoC: 大失败 → 失败 → 成功 → 困难成功 →
 * 极难成功), never to its top (大成功) — so an 极难成功 can't use it. The DM
 * hears only the result they settled on.
 */
const STASH = "stashed-critical";

export const stashedCritical: MechanicalHouseRule = {
  id: STASH,
  label: "暂存的大成功",
  version: 1,
  systems: ["coc7"],
  text: {
    dm: [
      "大成功落在死胡同上（这里本来就没有更多东西可给）时：照默认做法确认这里没有、并指向一条真实线索的方向；**同时**用 `grant_stashed_critical` 给掷出它的角色存一个「暂存的大成功」，在叙事里提一句他存下了。大成功有东西可给时照常给，不发。",
      "每个角色最多存 1 个；已经有了就不再发（工具会拒绝并告诉你），照默认做法接。",
      "存着的人以后某次检定掷完，自己决定用不用：用了，那次结果升一级（大失败→失败→成功→困难成功→极难成功，不会升成大成功）。引擎交给你的就是他选定之后的结果，照它叙述。",
    ].join("\n"),
    npc: "你可能存着一个「暂存的大成功」（死胡同上掷出的大成功换来的）。之后某次检定掷完，会问你用不用：用了，这次结果升一级（不会升成大成功），用掉就没了。值得的时候再用——比如能把失败变成成功、或者躲开一次大失败。",
  },
  resources: [{ id: STASH, label: "暂存的大成功", max: 1 }],
  tools: [
    {
      name: "grant_stashed_critical",
      description:
        "村规「暂存的大成功」：某角色的大成功落在死胡同上（没有更多东西可给）时，给他存一个，之后他可以用来把一次检定结果升一级。每人最多 1 个，已有则拒绝。仍要照默认做法确认这里没有、指向一条真实线索的方向。仅 DM 可用。",
      params: { actor: z.string() },
      run(args, table) {
        const actor = String(args["actor"]);
        const name = table.nameOf(actor);
        if (name === undefined)
          return { ok: false, text: `${actor} 不在这张桌上，没有发。actor 写角色的 id。` };
        if ((table.held(actor)[STASH] ?? 0) >= 1)
          return {
            ok: false,
            text: `${name} 已经存着一个暂存的大成功了（每人最多 1 个），这次不再发；照默认做法接：确认这里没有，指向一条真实线索的方向。`,
          };
        table.add(actor, STASH, 1);
        return {
          ok: true,
          text: `给 ${name} 存下了一个暂存的大成功（1/1）。在叙事里告诉他；也别忘了确认这里没有、指向一条真实线索的方向。`,
        };
      },
    },
  ],
  afterRoll({ outcome, check, checks, sheet, held }) {
    if ((held[STASH] ?? 0) < 1 || !checks.ladder) return undefined;
    const { tiers } = checks.ladder;
    const up = checks.ladder.raise(outcome, check, sheet);
    // Never to the top rung; and a step that changes nothing isn't offered.
    if (up === undefined || up.tier === tiers[tiers.length - 1]?.id) return undefined;
    if (up.tier === outcome.tier && up.success === outcome.success) return undefined;
    const label = (tier: string) => tiers.find((t) => t.id === tier)?.label ?? tier;
    const from = label(outcome.tier);
    const to = label(up.tier);
    const note = `用掉暂存的大成功：${from} → ${to}`;
    return {
      take: `用掉它：${from} → ${to}`,
      decline: "不用",
      question: `你存着一个暂存的大成功。这次${check.skill}掷出「${from}」；用掉它就变成「${to}」${up.success ? "（检定通过）" : "（仍然没通过）"}。用掉就没了。用不用？`,
      outcome: { ...up, detail: `${outcome.detail}；${note}` },
      note,
      spend: { [STASH]: 1 },
    };
  },
};
