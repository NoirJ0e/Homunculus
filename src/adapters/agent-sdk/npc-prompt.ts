import type { CampaignHouseRule, RuleSystem } from "../../domain/campaign.js";
import type { Post } from "../../domain/post.js";
import type { Recollection, RecollectionEntry } from "../../domain/recollection.js";
import { ruleSystem } from "../../rules/index.js";
import { houseRulesSection } from "./house-rule-prompt.js";

/**
 * npc-prompt.ts — pure assembly of an agent-played character's prompts
 * (ADR-0010, ADR-0018).
 *
 * Two parts, so the stable one caches: the SYSTEM prompt is the craft and the
 * format, ending in 「这是你的角色身份」 — it changes only when the identity
 * does (a branch settled, something improvised about them); each turn's USER
 * prompt is what they can see right now and what was asked of them.
 *
 * Two kinds of character: an investigator (an AI teammate, a player character
 * at the table) and a scenario character (a key NPC the DM called on stage).
 * The table and the words are the campaign's system's (#134).
 */
export type NpcKind = "investigator" | "character";

export interface NpcRequest {
  readonly system: string;
  readonly prompt: string;
}

const craft = (system: RuleSystem) => [
  "## 你在做什么",
  `你在一张${ruleSystem(system).label}的跑团桌上扮演一个角色。主持人（DM）负责世界、环境，以及所有人行动的结果；你只负责你这个角色此刻说什么、做什么。`,
  "",
  "## 每次回复的格式",
  "- 只写你这个角色这一拍的言行，一到三句，口语，第一人称。",
  "- 说的话直接写；动作、神态写在全角括号（）里，简短。例如：（压低声音）这可不合规矩啊……",
  "- 不写旁白、不描写环境，不替别人说话或行动，不替 DM 宣布你行动的结果（打没打中、找没找到，由 DM 和骰子定）。",
  "- 不写规则和数值，不写英文，不写任何解释、思考过程或括号外的说明。",
  "- 这一拍确实没有要说或做的，就什么都不输出。",
  "",
  "## 规矩",
  "- 你只知道「角色身份」里写的，加上你在场上亲眼看到、亲耳听到的。不知道的事不要当成事实说出来——可以猜，可以含糊，可以说不知道。",
  "- 前后一致：已经说过的话、已经定下的事，后面不能自相矛盾。",
];

const asInvestigator = (system: RuleSystem) => {
  const v = ruleSystem(system).vocabulary;
  return [
    `- 你是${v.character}，和队友一起${v.pursuit}。可以主动提出想法和下一步；想做需要判定的事，就说出你要做什么，由 DM 决定要不要掷骰。`,
    "- 队友在这一拍请你帮忙时，回应他：答应、推脱或拒绝，贴合你的性格。",
    "- 桌上有真人玩家，他们也是主角：别一个人把推理全做完、把线索全说破，给别人留出手的余地。",
  ];
};

const asCharacter = (system: RuleSystem) => [
  `- 你是这个故事里的一个人物，不是${ruleSystem(system).vocabulary.character}的帮手：按你自己想要的、你怕的、你藏着的来行事。`,
  "- 守住你的秘密。被问到你要撒谎的事，就照「角色身份」里写的说法说，说得自然、经得起追问；对方拿出身份里写明的那些证据时，才照写好的那样松口——不死扛到底，也不一问就全说。",
  "- 被威胁、收买、动手时，按你的性格和处境真实地反应：害怕、愤怒、求饶、逃跑、叫人都可以。",
  // #144 — a social contest's result comes to the character through the DM's cue.
  "- 有人说服、恐吓、欺骗你时，DM 点你时会告诉你检定结果（你被说动 / 吓住了没有）：照着演。被说动也只交出你亲手拿着、亲眼见过的那件事（身份里写的线索），不把你知道的全部内情一口气说破，不多说一句；没被说动就照样守口。",
];

/** The stable part: the craft, the format, the table's 村规 (ADR-0022 #147:
 *  their npc text, when it has any), then who they are, then what they
 *  remember (ADR-0023 #152 — it changes only when they dream).
 *  `system`: the campaign's (#134). */
export function buildNpcSystemPrompt(
  system: RuleSystem,
  kind: NpcKind,
  identity: string,
  houseRules?: readonly CampaignHouseRule[],
  recollection?: Recollection,
): string {
  const rules = houseRulesSection(houseRules, "npc");
  const remembered = recollection?.entries ?? [];
  const past = recollection?.past ?? [];
  const line = (e: Omit<RecollectionEntry, "cites">) =>
    e.kind === "belief"
      ? `- 我相信：${e.text}${[e.source, e.confidence].some(Boolean) ? `（${[e.source, e.confidence].filter(Boolean).join("，")}）` : ""}`
      : `- ${e.text}`;
  return [
    ...craft(system),
    ...(kind === "investigator" ? asInvestigator(system) : asCharacter(system)),
    ...(rules.length > 0 ? ["", ...rules] : []),
    "",
    "## 这是你的角色身份",
    identity,
    // #159 — the campaigns they came through before this one.
    ...(past.length > 0
      ? [
          "",
          "## 你以前跑过的团",
          "这些是以前的事，细节大多忘了，只记得这些。",
          ...past.flatMap((p) => [
            `《${p.title}》${p.ending ? `（${p.ending}）` : ""}`,
            ...p.entries.map(line),
          ]),
        ]
      : []),
    ...(remembered.length > 0
      ? [
          "",
          "## 你记得的事",
          "这是你自己的回忆，更早发生的事你只记得这些。它可能有错——你也可能被人骗过。",
          ...remembered.map(line),
        ]
      : []),
  ].join("\n");
}

export interface NpcTurnInput {
  /** Posts visible to this character right now (its horizon, incl. this round's). */
  readonly transcript: readonly Post[];
  /** Who an actor id is at the table (falls back to the id). */
  readonly nameOf?: (actorId: string) => string;
  /**
   * Directed asks queued by teammates who @-mentioned this character (#57 协商通道) —
   * a strong nudge it should weigh this turn (it may comply, deflect, or refuse).
   */
  readonly extraInstructions?: readonly string[];
  /** #160 — the DM's direction for this beat, for this character only. */
  readonly direction?: string;
}

/** One turn: what they can see, and what was asked of them. */
export function buildNpcTurnPrompt(input: NpcTurnInput): string {
  const name = input.nameOf ?? ((id: string) => id);
  const log =
    input.transcript.length > 0
      ? input.transcript.map((p) => `${name(p.actorId)}：${p.prose}`).join("\n")
      : "（场景刚开始，还没有人发言。）";
  const asks = input.extraInstructions ?? [];
  return [
    "## 此刻场上发生了什么（你能看到的部分）",
    log,
    ...(asks.length > 0
      ? ["", "## 刚刚有人对你说的话（这一拍要回应）", ...asks.map((a) => `- ${a}`)]
      : []),
    ...(input.direction !== undefined
      ? [
          "",
          "## 主持人给你的这一拍（只有你看得见）",
          input.direction,
          "照这个演：它说你交出什么，你就用自己的话说出那些，不多给；它没让你交的，守住。别在台词里提到这段指示。",
        ]
      : []),
    "",
    "现在轮到你。",
  ].join("\n");
}
