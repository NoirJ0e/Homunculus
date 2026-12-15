import type { Clue, Scenario } from "./scenario.js";

/**
 * scenario-ledger.ts — the running state of a campaign's scenario and what the
 * DM reads from it (ADR-0017, #94). The engine holds the scenario and the
 * ledger; the DM pulls what it needs (a person, a place, the gaps) instead of
 * carrying the whole module in its prompt, and records what the players find
 * by clue id. Pure: the store and the tools are thin around this.
 */

export interface Ledger {
  /** Clue ids the players have found, in order. */
  readonly discovered: readonly string[];
}

export const EMPTY_LEDGER: Ledger = { discovered: [] };

const nameOf = (s: Scenario, id: string): string =>
  s.npcs.find((n) => n.id === id)?.name ?? s.locations.find((l) => l.id === id)?.name ?? id;

const clueLine = (s: Scenario, c: Clue, found: boolean) =>
  `- ${c.id}${found ? "（已发现）" : ""}［${c.vector}/${c.tier}${c.check ? `/需${c.check}` : ""}］→ 结论 ${c.revelation}：${c.text}` +
  (c.leadsTo.length > 0
    ? `（通向 ${c.leadsTo.map((n) => `${nameOf(s, n)}(${n})`).join("、")}）`
    : "");

/** What the DM opens the campaign with: the public side, the truth in brief,
 *  and an index of the nodes — the details are a tool call away. */
export function scenarioBrief(s: Scenario): string {
  const core = s.revelations.filter((r) => r.core);
  return [
    `【团本】《${s.title}》——${s.tone}`,
    "",
    "【玩家已知的开场】",
    s.public.hook,
    s.public.background,
    "",
    "【真相——只有你知道，严禁对玩家泄露】",
    s.truth.summary,
    "硬事实（跑团中任何时候都不能违背）：",
    ...s.truth.facts.map((f) => `- ${f.id}：${f.text}`),
    "",
    "【玩家要得出的核心结论】",
    ...core.map((r) => `- ${r.id}：${r.text}`),
    "",
    "【人物】" + s.npcs.map((n) => `${n.name}(${n.id})`).join("、"),
    "【地点】" + s.locations.map((l) => `${l.name}(${l.id})`).join("、"),
    `【开场就能接触】${s.opening.map((o) => `${nameOf(s, o)}(${o})`).join("、")}`,
    `【世界时钟】${s.clocks.map((c) => `${c.name}(${c.id})`).join("、")}`,
    ...((s.hooks ?? []).length > 0
      ? [
          "",
          "【这桌调查员和故事的牵连——在合适的时候让它们浮出水面】",
          ...(s.hooks ?? []).map((h) => `- ${h.name}：${h.text}`),
        ]
      : []),
    "",
    "人物的动机、秘密、所知与谎言用 npc_card 查；地点的线索用 place_card 查；还差哪些线索用 gap_view 查。玩家拿到一条线索时用 discover_clue 记下它的 id。",
  ].join("\n");
}

export function npcCard(s: Scenario, id: string, ledger: Ledger): string | undefined {
  const n = s.npcs.find((x) => x.id === id);
  if (!n) return undefined;
  const carried = s.clues.filter((c) => c.carriers.includes(id));
  return [
    `【${n.name}】(${n.id})`,
    `动机：${n.motive}`,
    `资源：${n.resources}`,
    `秘密：${n.secret}`,
    `知道：${n.knows.join("、") || "无"}`,
    ...n.lies.map((l) => `谎言：关于 ${l.about}——${l.why}（能拆穿：${l.exposedBy.join("、")}）`),
    ...n.reactsTo.map((r) => `反应：${r.trigger} → ${r.action}`),
    `死后：${n.onDeath.remains}`,
    "能从这个人身上得到的线索：",
    ...(carried.length > 0
      ? carried.map((c) => clueLine(s, c, ledger.discovered.includes(c.id)))
      : ["- 无"]),
  ].join("\n");
}

export function placeCard(s: Scenario, id: string, ledger: Ledger): string | undefined {
  const l = s.locations.find((x) => x.id === id);
  if (!l) return undefined;
  const carried = s.clues.filter((c) => c.carriers.includes(id));
  const horror = s.horror.filter((h) => h.at === id);
  return [
    `【${l.name}】(${l.id})`,
    l.description,
    ...horror.map((h) => `恐怖时刻：${h.text}`),
    `被毁后：${l.onDestroyed.remains}`,
    "这里能找到的线索：",
    ...(carried.length > 0
      ? carried.map((c) => clueLine(s, c, ledger.discovered.includes(c.id)))
      : ["- 无"]),
  ].join("\n");
}

/** Each core conclusion: what the players have, what is still out there and
 *  where. The DM's view of where the table is stuck. */
export function gapView(s: Scenario, ledger: Ledger): string {
  return s.revelations
    .filter((r) => r.core)
    .map((r) => {
      const own = s.clues.filter((c) => c.revelation === r.id);
      const found = own.filter((c) => ledger.discovered.includes(c.id));
      const open = own.filter((c) => !ledger.discovered.includes(c.id));
      return [
        `${r.id}「${r.text}」：已发现 ${found.length}/${own.length}`,
        ...open.map(
          (c) =>
            `  · 未发现 ${c.id}，在 ${c.carriers.map((k) => `${nameOf(s, k)}(${k})`).join("、")}`,
        ),
      ].join("\n");
    })
    .join("\n");
}

/** Record a found clue. Unknown ids are refused; finding one twice is a no-op. */
export function discoverClue(
  s: Scenario,
  ledger: Ledger,
  id: string,
): { ok: true; ledger: Ledger; text: string } | { ok: false; text: string } {
  const c = s.clues.find((x) => x.id === id);
  if (!c)
    return { ok: false, text: `没有线索「${id}」。用 place_card / npc_card / gap_view 查准 id。` };
  if (ledger.discovered.includes(id))
    return { ok: true, ledger, text: `线索「${id}」之前已经记过了。` };
  const next: Ledger = { ...ledger, discovered: [...ledger.discovered, id] };
  const own = s.clues.filter((x) => x.revelation === c.revelation);
  const found = own.filter((x) => next.discovered.includes(x.id)).length;
  return {
    ok: true,
    ledger: next,
    text:
      `已记下线索「${id}」→ 结论 ${c.revelation}（已发现 ${found}/${own.length}）。` +
      (c.leadsTo.length > 0
        ? `它把调查引向：${c.leadsTo.map((n) => `${nameOf(s, n)}(${n})`).join("、")}。`
        : ""),
  };
}
