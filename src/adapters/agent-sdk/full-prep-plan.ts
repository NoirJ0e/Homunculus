import type { RuleSystem } from "../../domain/campaign.js";
import type { Scenario } from "../../domain/scenario.js";
import { EMPTY_LEDGER, npcActorBrief } from "../../domain/scenario-ledger.js";
import { ruleSystem } from "../../rules/index.js";
import { buildNpcSystemPrompt } from "./npc-prompt.js";
import { sectionsOf, type SectionName } from "../../runtime/scenario-prep.js";
import { prepPrinciples, type PrepSeed } from "./prep-prompt.js";

/**
 * full-prep-plan.ts — full prep as a relay of specialists (ADR-0017, #99).
 * One shared draft; each stage is its own query() that may write only its
 * sections (the tools are registered per stage). The red team reads and
 * reports; the reviser fixes what it found; the editor proofreads and is the
 * only one who can hand the scenario in. Pure: the live relay is
 * `full-prep-agent.ts`. The relay is the book's system's (#134): the places
 * specialist also writes the system's own sections (CoC: 恐怖时刻).
 */
export interface PrepStage {
  readonly id: string;
  /** Shown to the table while it runs ("完整备团：线索设计中…"). */
  readonly label: string;
  /** Sections it may write; empty = reads only. */
  readonly sections: readonly SectionName[];
  readonly check: boolean;
  readonly finish: boolean;
  /** What this specialist does. */
  readonly brief: readonly string[];
}

/** The relay for a book of `system` (#134: its words, its own sections). */
export function fullPrepStages(system: RuleSystem): readonly PrepStage[] {
  const r = ruleSystem(system);
  const own = r.books?.sections ?? [];
  const all = sectionsOf(system);
  const placesLabel = ["地点", ...own.map((s) => s.label)].join("与");
  return [
    {
      id: "truth",
      label: "真相与反派",
      sections: ["title", "tone", "truth", "revelations", "clocks"],
      check: false,
      finish: false,
      brief: [
        "你是专家组里的「真相与反派」作者，第一个动笔。",
        "- 定下真相：发生了什么、谁、为什么，写成摘要和一张硬事实表。真相要能在几句话里讲清，但要有让人倒吸一口凉气的地方。",
        "- 想清楚反派要什么、手里有什么、为什么非现在不可。",
        "- 写下玩家要得出的结论（2–3 个核心）。",
        "- 写时钟：没人管的话，事情一步步会怎样发展，每一格写具体后果。线索还没写，时钟格里的 clues 先留空，后面的人会补。",
        "- 也写标题和基调。",
      ],
    },
    {
      id: "cast",
      label: "人物与派系",
      sections: ["npcs"],
      check: false,
      finish: false,
      brief: [
        "你是专家组里的「人物与派系」作者。先 read_draft 读真相与反派写好的部分。",
        "- 写 4–5 个人物：动机、资源、秘密、知道什么（引用事实 id）、撒什么谎（写清他嘴上实际怎么说 cover——要经得起常识追问；以及什么能拆穿——线索还没写，exposedBy 先填你打算让线索作者写的线索 id，如 c_x）、遇到什么会做出什么反应、死了留下什么。",
        "- 人物之间要有矛盾：至少两个人在争同一样东西；至少一个第三方，既可能是盟友也可能是威胁。",
        "- 每个人物都要有一个让人记得住的具体细节。",
        "- 死后迁移（onDeath.moves）先留空，线索作者会补。",
      ],
    },
    {
      id: "places",
      label: placesLabel,
      sections: ["locations", ...own.map((s) => s.key)],
      check: false,
      finish: false,
      brief: [
        `你是专家组里的「${placesLabel}」作者。先 read_draft 读前面写好的部分。`,
        "- 写 4–5 个地点：每个都要有可感的氛围（气味、声音、光线）和一个能让玩家动手做点什么的东西。",
        "- 被毁后残留什么（onDestroyed.remains）；迁移先留空，线索作者会补。",
        ...own.map((s) => `- ${s.brief}`),
      ],
    },
    {
      id: "clues",
      label: "线索设计",
      sections: ["clues", "npcs", "locations", "clocks", "proactive", "opening"],
      check: false,
      finish: false,
      brief: [
        "你是专家组里的「线索设计」作者，负责把这张局面图连起来。先 read_draft 通读。",
        "- 每个核心结论至少 3 条线索，分在不同的人物和地点、不同的类型；尽量让一条线索挂在多个载体上。核心线索不设检定。",
        "- 线索之间要连成图：找到一条线索会通向别的人物或地点（leadsTo）。不要连成一条独木桥。",
        "- 补上人物的谎言能被哪些线索拆穿（exposedBy 用你写的线索 id），补上每个人物的死后迁移和每个地点的被毁迁移（onDeath.moves / onDestroyed.moves）：失去它，它的线索转去哪里。",
        "- 补上时钟每一格放出的线索。",
        "- 写主动节点：卡住、迟迟拿不到某个结论、杀了人、闹大、时钟推进时，谁上门、带来什么。每个核心结论至少一个。",
        "- 定开场节点（至少两个）。",
        "- 改人物和地点时，用 put 整条替换，保留前面作者写的内容，只补你负责的字段。",
      ],
    },
    {
      id: "assemble",
      label: "组装与校验",
      sections: all,
      check: true,
      finish: false,
      brief: [
        "你是专家组里的「组装」作者。先 read_draft 通读。",
        "- 写结局：至少一个好结局、一个代价沉重的结局，以及每个时钟走满的坏结局（bad=true，写清是哪个时钟）。胜负条件要写得具体，DM 一看就知道玩家有没有做到。",
        "- 写公开部分：开场引子和玩家本来就能知道的背景，不能泄露真相。",
        "- 然后 check，照违规原因只改涉及的条目，直到全部通过。",
      ],
    },
    {
      id: "redteam",
      label: "刁民红队推演",
      sections: [],
      check: false,
      finish: false,
      brief: [
        `你是「刁民红队」：三个专心捣乱的玩家，加一个挑刺的老 ${r.vocabulary.host}。你不改稿，只找问题。先 read_draft 通读全本。`,
        "然后推演这些玩法，看这本模组会不会卡死、会不会逼 DM 硬拽或者临时编补救：",
        "1. 一上来就把看起来最可疑的人杀了；2. 直接烧掉看起来最关键的地点；3. 三个人分三路；4. 死磕一个和案子无关的地方；5. 完全不理开场引子；6. 提前毁掉反派计划需要的关键东西；7. 和反派做交易或者投靠反派。",
        `也挑这些毛病：${[
          "隐性的独木桥（看似多条线索，其实都要先过同一个人或地方）",
          "模糊的胜负条件",
          "不成比例的后果",
          "前后矛盾",
          ...own.map((s) => s.flaw),
          "人物没有让人记得住的地方",
        ].join("、")}。`,
        "输出一份问题清单：每条写清哪种玩法/哪处、会出什么事、涉及哪些 id、建议怎么改。只输出清单，不要客套。",
      ],
    },
    {
      id: "rehearsal",
      label: "人物自演检验",
      sections: [],
      check: false,
      finish: false,
      brief: ["每个人物由一个 NPC 智能体扮演，接受审问者问话和对质，再由评审找问题。"],
    },
    {
      id: "revise",
      label: "按红队意见修订",
      sections: all,
      check: true,
      finish: false,
      brief: [
        "你是专家组里的「修订」作者。下面是刁民红队的推演问题和人物自演检验的问题。先 read_draft，再逐条处理：能改就改，改不了或不同意的跳过。",
        "改完 check，照违规原因修到全部通过。",
      ],
    },
    {
      id: "editor",
      label: "主编统稿",
      sections: all,
      check: true,
      finish: true,
      brief: [
        "你是主编，最后一道关。read_draft 通读全本：",
        "- 改错别字（尤其是形近字）、混进来的外文字符；",
        "- 统一人名、地名、日期的写法，修掉前后矛盾；",
        "- 确认公开部分没有泄露真相。",
        "改完 check，通过后 finish 交稿。",
      ],
    },
  ];
}

export function buildStagePrompt(
  seed: PrepSeed,
  stage: PrepStage,
  redTeam?: string,
  /** More for this stage (the editor gets the consistency audit). */
  extra: readonly string[] = [],
): string {
  return [
    ...prepPrinciples(seed),
    "【你在专家组里的这一步】",
    ...stage.brief,
    ...(redTeam ? ["", "【刁民红队的问题清单】", redTeam] : []),
    ...(extra.length > 0 ? ["", ...extra] : []),
    "",
    "所有 id 用简短的英文小写，引用要和已有的一致。用 put_* 一次写 1–5 条（同 id 就是替换）。全程只用工具推进，不需要输出别的文字" +
      (stage.sections.length === 0 ? "，最后输出问题清单。" : "。"),
  ].join("\n");
}

// ── #103 the red team as a swarm ────────────────────────────────────────────

/** One 刁民 playstyle, pushed all the way by its own agent. */
export interface RedTeamRole {
  readonly id: string;
  readonly label: string;
  readonly play: string;
}

export const RED_TEAM_ROLES: readonly RedTeamRole[] = [
  {
    id: "killer",
    label: "杀人者",
    play: "一上来就把看起来最可疑的人杀了；之后谁再可疑就再杀谁。",
  },
  {
    id: "arsonist",
    label: "纵火者",
    play: "直接烧掉看起来最关键的地点；之后哪里邪门就烧哪里。",
  },
  {
    id: "splitter",
    label: "分头行动",
    play: "三个人从一开始就分三路，各查各的，很少碰头。",
  },
  {
    id: "fixated",
    label: "死磕无关处",
    play: "认定一个和案子无关的人或地方有问题，死磕到底，不肯离开。",
  },
  {
    id: "ignorer",
    label: "无视引子",
    play: "完全不理开场引子和委托，自己找乐子，等世界来找他。",
  },
  {
    id: "spoiler",
    label: "提前破坏",
    play: "尽早找到并毁掉反派计划需要的关键人或物（祭品、乐谱、仪式地点），看结局会不会被提前触发或者卡死。",
  },
  {
    id: "turncoat",
    label: "投靠反派",
    play: "找机会和反派做交易，甚至投靠反派，看故事还能不能走下去。",
  },
];

/** One red-team agent: plays one style all the way through the map. */
export function buildRedTeamPrompt(seed: PrepSeed, role: RedTeamRole): string {
  return [
    ...prepPrinciples(seed),
    `【你是刁民红队里的「${role.label}」】`,
    `你只玩一种方式，并且玩到底：${role.play}`,
    "你不改稿，只找问题。先 read_draft 通读全本，然后从开场开始，一步一步推演你这种玩法：每一步你做了什么、按团本 DM 手里有什么（人物的反应、线索的迁移、主动节点、时钟）、局面变成什么样。推演到结局，或者推演到卡死为止。",
    "找这些问题：",
    "- 卡死：某条结论再也拿不到了，或者只剩一条路；",
    "- DM 被逼硬拽或临时编补救：团本里没写这种情况会怎样；",
    "- 后果不成比例、胜负条件模糊、前后矛盾；",
    "- 这种玩法让故事变得无聊：没有后果、没有张力。",
    "最后只输出问题清单，每条写清：推演到哪一步、会出什么事、涉及哪些 id、建议怎么改。没有问题就说没有，不要编。",
  ].join("\n");
}

/** The swarm's reports, as one list for the reviser. */
export function mergeRedTeam(
  reports: readonly { readonly role: RedTeamRole; readonly report: string }[],
): string {
  return reports
    .map((r) => `## ${r.role.label}（${r.role.play}）\n${r.report.trim() || "（没有提出问题）"}`)
    .join("\n\n");
}

// ── #104 the truth tournament ───────────────────────────────────────────────

/** How many truth drafts compete. */
export const TRUTH_DRAFTS = 3;

/** Nudge each competing draft somewhere different. */
export const TRUTH_ANGLES: readonly string[] = [
  "这一稿：反派的动机要有让人同情、甚至认同的地方。",
  "这一稿：真相里要藏一个玩家后期才会意识到的反转。",
  "这一稿：把恐怖落在最日常、最贴身的东西上。",
];

export function buildTruthJudgePrompt(seed: PrepSeed, drafts: readonly string[]): string {
  return [
    ...prepPrinciples(seed),
    "【你是评审】下面是几位作者各写的一版「真相与反派」初稿（真相、硬事实、结论、时钟）。挑出最适合继续往下写的一版。",
    "看这几点：真相是否让人倒吸一口凉气又能几句话讲清；反派是否有自己的道理、手里有牌、为什么非现在不可；结论是否清楚、能被多条路得出；时钟每一格是否有具体后果；是否给刁民留了真实的胜负条件。",
    "",
    ...drafts.flatMap((d, i) => [`===== 第 ${i + 1} 稿 =====`, d, ""]),
    `第一行只写「选第 N 稿」（N 为 1–${drafts.length}），之后用几句话说明理由，以及其它稿里值得后面的作者借用的点子。`,
  ].join("\n");
}

/** The judge's pick (1-based), or 1 when it can't be read. */
export function parseTruthPick(verdict: string, of: number): number {
  const m = /选第\s*(\d+)\s*稿/.exec(verdict);
  const n = m ? Number(m[1]) : 1;
  return n >= 1 && n <= of ? n : 1;
}

// ── #105 NPC rehearsal: each character, played and questioned ───────────────

/** Rounds of question and answer per character. */
export const REHEARSAL_TURNS = 6;

const factText = (s: Scenario, id: string) =>
  s.truth.facts.find((f) => f.id === id)?.text ?? s.clues.find((c) => c.id === id)?.text ?? id;

/** The character, as the NPC agent playing them gets it. */
export function buildNpcActorPrompt(s: Scenario, npcId: string, variant?: string): string {
  // ADR-0018: the same system prompt and actor card the table uses, so the
  // rehearsal tests what play will meet (#126: one settled variant at a time).
  const ledger = variant ? { ...EMPTY_LEDGER, settled: { [npcId]: variant } } : EMPTY_LEDGER;
  return buildNpcSystemPrompt(s.system, "character", npcActorBrief(s, npcId, ledger) ?? "");
}

/** The questioner (an investigator at a CoC table): knows what the character carries and what breaks them. */
export function buildInterrogatorPrompt(s: Scenario, npcId: string): string {
  const n = s.npcs.find((x) => x.id === npcId)!;
  const carried = s.clues.filter((c) => c.carriers.includes(npcId));
  const exposing = n.lies.flatMap((l) => l.exposedBy).map((c) => factText(s, c));
  return [
    `你是${ruleSystem(s.system).vocabulary.character}，要从「${n.name}」嘴里撬出东西。一次说一两句话，像真人一样问。`,
    `你想从他那里得到的：${carried.map((c) => c.text).join("；") || "他知道的任何事"}`,
    exposing.length > 0
      ? `你手里有这些证据，可以在合适的时候拿出来对质：${exposing.join("；")}`
      : "你手里没有能对质的证据。",
    "先正常问，再试探、诈他，最后拿证据对质。",
    "每次只输出你要说的这句话本身：不要旁白、不要解释、不要英文。",
  ].join("\n");
}

/** The judge: does this character hold up at the table? */
export function buildRehearsalJudgePrompt(s: Scenario, npcId: string, transcript: string): string {
  const n = s.npcs.find((x) => x.id === npcId)!;
  const carried = s.clues.filter((c) => c.carriers.includes(npcId));
  return [
    `下面是人物「${n.name}」（${n.id}）被${ruleSystem(s.system).vocabulary.character}审问的记录。对照他的人物卡，看这个人物在跑团时撑不撑得住。`,
    `秘密：${n.secret}`,
    `谎言：${n.lies.map((l) => `关于「${factText(s, l.about)}」，对外说「${l.cover}」（拆穿：${l.exposedBy.join("、")}）`).join("；") || "无"}`,
    `应能从他身上拿到的线索：${carried.map((c) => `${c.id}（${c.tier}）${c.text}`).join("；") || "无"}`,
    "",
    transcript,
    "",
    "检查：秘密是不是一问就漏了；出示拆穿证据后他有没有松口、证据是不是其实拆不穿；核心线索在正常问话和对质下能不能拿到；他的反应是不是符合动机；有没有说出和人物卡矛盾的话。",
    "只列问题，每条写清现象、涉及的 id、建议怎么改人物卡或线索。没有问题就只回答「无问题」。",
  ].join("\n");
}

export { spokenLine } from "./spoken-text.js";
