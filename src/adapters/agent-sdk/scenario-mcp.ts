import { z } from "zod";
import {
  createSdkMcpServer,
  tool,
  type McpSdkServerConfigWithInstance,
  type SdkMcpToolDefinition,
} from "@anthropic-ai/claude-agent-sdk";
import { sceneId as brandScene, type CampaignId, type SceneId } from "../../domain/ids.js";
import {
  advanceClock,
  clockView,
  discoverClue,
  EMPTY_LEDGER,
  endingView,
  gapView,
  loseCarrier,
  noteBeat,
  noteFact,
  npcCard,
  placeCard,
  proactiveView,
  reachEnding,
  settleNpc,
  socialContest,
  triggerProactive,
  type ContestJudge,
  worldNotes,
} from "../../domain/scenario-ledger.js";
import type { CampaignScenarioStore } from "../../ports/scenario-store.js";
import { ruleSystem } from "../../rules/index.js";

/**
 * scenario-mcp.ts — the DM's window onto its campaign's scenario (ADR-0017,
 * #94): read a person, a place, the gaps; record a found clue by id. The
 * scenario and the ledger live in the store (they survive a restart and a
 * pause); each call reads them fresh.
 */
/** ADR-0018 — calling key characters on and off stage (the table's cast). */
export interface ScenarioStage {
  summon(scene: SceneId, id: string): { ok: boolean; text: string };
  dismiss(id: string): { ok: boolean; text: string };
  /** A character died: off stage, never back (#111). */
  retire(id: string): void;
}

/** What the table hears from the scenario tools. */
export interface ScenarioHooks {
  /** #154 — an ending is on record (结团): the characters dream it over. */
  readonly onEnding?: () => void;
}

export function scenarioTools(
  store: CampaignScenarioStore,
  campaign: CampaignId,
  stage?: ScenarioStage,
  hooks: ScenarioHooks = {},
): SdkMcpToolDefinition<any>[] {
  const text = (t: string, error = false) => ({
    content: [{ type: "text" as const, text: t }],
    ...(error && { isError: true }),
  });
  const read = () => {
    const s = store.scenario(campaign);
    return s && { s, ledger: store.ledger(campaign) ?? EMPTY_LEDGER };
  };
  const none = text("这个团没有团本。", true);
  // #134 — what a place card holds besides its clues: the book's system's own beats.
  const system = store.scenario(campaign)?.system;
  const own = system ? (ruleSystem(system).books?.sections ?? []).map((s) => s.label) : [];
  return [
    tool(
      "npc_card",
      "查一个人物：重要还是次要、动机、资源、秘密、知道什么、撒什么谎、遇到什么会怎样反应、能从他身上得到哪些线索。玩家和他打交道前先查。",
      { id: z.string() },
      async (a) => {
        const r = read();
        if (!r) return none;
        const card = npcCard(r.s, a.id, r.ledger);
        return text(card ?? `没有人物「${a.id}」。`, card === undefined);
      },
    ),
    tool(
      "place_card",
      `查一个地点：${["描述", ...own, "这里能找到哪些线索"].join("、")}。玩家到一个地方时先查。`,
      { id: z.string() },
      async (a) => {
        const r = read();
        if (!r) return none;
        const card = placeCard(r.s, a.id, r.ledger);
        return text(card ?? `没有地点「${a.id}」。`, card === undefined);
      },
    ),
    tool(
      "gap_view",
      "看局势：每个核心结论玩家已经拿到几条线索、还没拿到的在哪；每个时钟下一格会发生什么；还没用过的主动节点。觉得玩家卡住、或想给牌桌加压时查。",
      {},
      async () => {
        const r = read();
        if (!r) return none;
        return text(
          [
            "【缺口】",
            gapView(r.s, r.ledger),
            "【时钟】",
            clockView(r.s, r.ledger),
            "【主动节点】",
            proactiveView(r.s, r.ledger),
            "【即兴设定（world）】",
            worldNotes(r.ledger),
            "【结局】",
            endingView(r.s, r.ledger),
          ].join("\n"),
        );
      },
    ),
    tool(
      "advance_clock",
      "推进一个世界时钟一格：返回这一格写好的后果（在叙事里让玩家感受到，不报刻度）和它放进世界的线索；走满即坏结局。玩家拖延、原地打转、闹得太大时用。",
      { id: z.string() },
      async (a) => {
        const r = read();
        if (!r) return none;
        const d = advanceClock(r.s, r.ledger, a.id);
        if (d.ok) store.setLedger(campaign, d.ledger);
        return text(d.text, !d.ok);
      },
    ),
    tool(
      "reach_ending",
      "玩家走到了一个结局（达成了它的条件，或者时钟走满）：记下它。之后照它主持收尾和余波，结局已定的事不再翻案。条件还不具备、但玩家确实用别的办法做到了（比如没查清就先烧了它）时，用 how 写明他们怎么做到的。",
      { id: z.string(), how: z.string().optional() },
      async (a) => {
        const r = read();
        if (!r) return none;
        const d = reachEnding(r.s, r.ledger, a.id, a.how);
        if (d.ok) {
          store.setLedger(campaign, d.ledger);
          hooks.onEnding?.();
        }
        return text(d.text, !d.ok);
      },
    ),
    tool(
      "note_fact",
      "记下你现场编出来的东西（新路人的名字和样子、某人说过的话、某处的陈设），挂在它所属的人物或地点 id 上，新角色和其他挂在 world 上。下次查那张卡时会一起带回来，保证前后一致。不能用来改写硬事实或线索。",
      { on: z.string(), text: z.string() },
      async (a) => {
        const r = read();
        if (!r) return none;
        const d = noteFact(r.s, r.ledger, a.on, a.text);
        if (d.ok) store.setLedger(campaign, d.ledger);
        return text(d.text, !d.ok);
      },
    ),
    tool(
      "settle_npc",
      "定下一个人物是哪一种人（团本里写了几种可能、要看场上情况的人物，npc_card 里会列出分支）：比如检定成功/失败之后。定下后不能再改；定下前不能召他上场。",
      { id: z.string(), variant: z.string() },
      async (a) => {
        const r = read();
        if (!r) return none;
        const d = settleNpc(r.s, r.ledger, a.id, a.variant);
        if (d.ok) store.setLedger(campaign, d.ledger);
        return text(d.text, !d.ok);
      },
    ),
    tool(
      "lose_carrier",
      "一个人物死了、或一个地点被毁了：按团本写好的去向迁移线索，返回留下了什么、线索去了哪、有没有线索因此断了、世界会怎么反应。玩家杀人、放火、炸房子之后立刻调用。",
      { id: z.string() },
      async (a) => {
        const r = read();
        if (!r) return none;
        const d = loseCarrier(r.s, r.ledger, a.id);
        if (d.ok) {
          store.setLedger(campaign, d.ledger);
          stage?.retire(a.id);
        }
        return text(d.text, !d.ok);
      },
    ),
    tool(
      "trigger_proactive",
      "让一个主动节点发生：谁上门、带来哪些线索。玩家卡住、迟迟拿不到某个结论、杀了人、闹大时用（每个只能用一次）。",
      { id: z.string() },
      async (a) => {
        const r = read();
        if (!r) return none;
        const d = triggerProactive(r.s, r.ledger, a.id);
        if (d.ok) store.setLedger(campaign, d.ledger);
        return text(d.text, !d.ok);
      },
    ),
    tool(
      "discover_clue",
      "玩家拿到了一条线索：按 id 记下来（用 place_card / npc_card / gap_view 查 id）。返回它指向的结论进度和它把调查引向哪里。",
      { id: z.string() },
      async (a) => {
        const r = read();
        if (!r) return none;
        const d = discoverClue(r.s, r.ledger, a.id);
        if (d.ok) store.setLedger(campaign, d.ledger);
        return text(d.text, !d.ok);
      },
    ),
    ...(stage
      ? [
          tool(
            "summon_npc",
            "让一个重要人物到场：玩家要见他、他找上门、或者他本来就在这里时调用。之后用 nominate 让这个人物开口——人物由自己的 agent 扮演，台词不要代说，也不占每轮的点名名额。次要人物不用召唤，你直接代言。",
            { id: z.string(), sceneId: z.string() },
            async (a) => {
              const r = stage.summon(brandScene(a.sceneId), a.id);
              return text(r.text, !r.ok);
            },
          ),
          tool(
            "dismiss_npc",
            "让一个重要人物离场（他走了，或者玩家离开了他所在的地方）。",
            { id: z.string() },
            async (a) => {
              const r = stage.dismiss(a.id);
              return text(r.text, !r.ok);
            },
          ),
        ]
      : []),
  ];
}

/**
 * #96 — called on every DM narration: counts quiet beats in the ledger and,
 * once the table is stuck, returns the engine's nudge to append to the
 * narrate result.
 */
export function scenarioBeat(
  store: CampaignScenarioStore,
  campaign: CampaignId,
): () => string | undefined {
  return () => {
    const s = store.scenario(campaign);
    if (!s) return undefined;
    const b = noteBeat(s, store.ledger(campaign) ?? EMPTY_LEDGER);
    store.setLedger(campaign, b.ledger);
    return b.hint;
  };
}

/**
 * #145 — `call_check`'s judge for a social contest: what pressing this
 * character about this lie / conclusion takes, from the ledger as it stands.
 */
export function scenarioContest(store: CampaignScenarioStore, campaign: CampaignId): ContestJudge {
  return (q) => {
    const s = store.scenario(campaign);
    if (!s) return { kind: "refused", text: "这个团没有团本，没法按证据定难度。" };
    return socialContest(s, store.ledger(campaign) ?? EMPTY_LEDGER, q);
  };
}

export const SCENARIO_TOOLS = [
  "npc_card",
  "place_card",
  "gap_view",
  "advance_clock",
  "reach_ending",
  "note_fact",
  "settle_npc",
  "lose_carrier",
  "trigger_proactive",
  "discover_clue",
  "summon_npc",
  "dismiss_npc",
].map((t) => `mcp__scenario__${t}`);

export function createScenarioMcpServer(
  store: CampaignScenarioStore,
  campaign: CampaignId,
  stage?: ScenarioStage,
  hooks?: ScenarioHooks,
): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: "scenario",
    version: "0.1.0",
    alwaysLoad: true,
    tools: scenarioTools(store, campaign, stage, hooks),
  });
}

/** The scenario tool server, as the composition layer holds it (#124: it never
 *  imports the SDK itself). */
export type ScenarioMcpServer = McpSdkServerConfigWithInstance;
