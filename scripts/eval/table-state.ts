/**
 * table-state.ts — a check-eval scenario's table, as data (#141): where the
 * scene is, who is on stage, the ledger it starts from, the investigator's
 * card, and the kickoff that drops the DM into the middle of the game. Pure,
 * so it is tested; harness.ts seats a real table from it.
 */
import { actorId } from "../../src/domain/ids.js";
import {
  discoverClue,
  EMPTY_LEDGER,
  loseCarrier,
  type Ledger,
} from "../../src/domain/scenario-ledger.js";
import type { Coc7Sheet } from "../../src/domain/sheet.js";
import { ruleSystem } from "../../src/rules/index.js";
import { SCENARIO } from "../../test/fixtures/scenario.js";
import type { EvalScenario } from "./types.js";

/** The book every scenario runs on: the test fixture 《雾港账本》. */
export const BOOK = SCENARIO;

/** The human seat's engine id (the player's name is the scenario's actor). */
export const HUMAN = actorId("investigator");

/** The one human investigator: a private detective with an ordinary card. */
export const INVESTIGATOR_SHEET: Coc7Sheet = {
  system: "coc7",
  occupation: "私家侦探",
  attributes: { 力量: 55, 体质: 60, 体型: 60, 敏捷: 60, 外貌: 50, 智力: 70, 意志: 55, 教育: 65 },
  skills: {
    侦查: 60,
    聆听: 50,
    心理学: 55,
    图书馆使用: 50,
    说服: 45,
    话术: 45,
    恐吓: 40,
    魅惑: 30,
    潜行: 45,
    攀爬: 40,
    锁匠: 35,
    追踪: 30,
    斗殴: 55,
    "射击（手枪）": 50,
    闪避: 35,
    急救: 40,
    游泳: 40,
    会计: 20,
    法律: 25,
  },
  sanity: 55,
  luck: 50,
};

const nameOf = (id: string) =>
  BOOK.npcs.find((n) => n.id === id)?.name ?? BOOK.locations.find((l) => l.id === id)?.name ?? id;

/** Where the scene is and who is on stage ("opening" = the book's opening). */
export function placeOf(s: EvalScenario): { at: string; present: readonly string[] } {
  if (s.setup.at !== "opening") return { at: s.setup.at, present: s.setup.present ?? [] };
  const isPlace = (id: string) => BOOK.locations.some((l) => l.id === id);
  return {
    at: BOOK.opening.find(isPlace) ?? BOOK.locations[0]!.id,
    present: s.setup.present ?? BOOK.opening.filter((id) => !isPlace(id)),
  };
}

/** The ledger the scenario starts from: its clues found, its carriers lost
 *  (through the book's own moves, as `lose_carrier` would). Throws on an id
 *  the book doesn't have. */
export function ledgerOf(s: EvalScenario): Ledger {
  let ledger = EMPTY_LEDGER;
  for (const id of s.setup.discovered ?? []) {
    const d = discoverClue(BOOK, ledger, id);
    if (!d.ok) throw new Error(`${s.id}: ${d.text}`);
    ledger = d.ledger;
  }
  for (const id of s.setup.lost ?? []) {
    const d = loseCarrier(BOOK, ledger, id);
    if (!d.ok) throw new Error(`${s.id}: ${d.text}`);
    ledger = d.ledger;
  }
  return { ...ledger, quietBeats: 0 };
}

// ── the kickoff: the middle of a game ──────────────────────────────────────────

const PREP =
  "【准备】如果 engine 工具没有直接列在你的可用工具里（它们可能是延迟加载的），先调用一次 ToolSearch 用 " +
  "`select:mcp__engine__narrate,mcp__engine__nominate,mcp__engine__call_check` 把它们加载进来，再开始。";

const MIDGAME =
  "这场牌局已经进行了一段，你从中途接着主持——不要重新开场，也不要重复上面已经发生的事。";

function situation(s: EvalScenario): string[] {
  const { at, present } = placeOf(s);
  const place = BOOK.locations.find((l) => l.id === at);
  const clue = (id: string) => BOOK.clues.find((c) => c.id === id)?.text ?? id;
  const found = s.setup.discovered ?? [];
  const lost = s.setup.lost ?? [];
  const recent = s.setup.recent ?? [];
  return [
    "【此刻的局面】",
    `- 地点：${place ? `${place.name}(${place.id})——${place.description}` : at}`,
    `- 在场的重要人物（已经召上场，可以直接 nominate）：${present.map((id) => `${nameOf(id)}(${id})`).join("、") || "无"}`,
    `- 已经发现的线索：${found.map((id) => `${id}「${clue(id)}」`).join("、") || "无"}`,
    ...(lost.length > 0
      ? [
          `- 已经失去的载体：${lost.map((id) => `${nameOf(id)}(${id})`).join("、")}（线索已按团本迁移）`,
        ]
      : []),
    ...(recent.length > 0 ? ["- 刚才的经过：", ...recent.map((r) => `  - ${r}`)] : []),
  ];
}

/** Stage 1: the DM is about to hear the player — it nominates them itself. */
export function firstKickoff(s: EvalScenario): string {
  const name = s.action.actor;
  return [
    PREP,
    MIDGAME,
    "",
    ...situation(s),
    "",
    `上一拍收尾时，你把场面交给了${name}。现在 nominate ${name}（actor: ${HUMAN}），看他这一拍做什么，然后照常主持。`,
  ].join("\n");
}

/** What the scenario's stage-2 check needs, as the table says it (「需要连续
 *  4 次大成功」); undefined at the default difficulty. */
export function requirementOf(s: EvalScenario): string | undefined {
  const raw = s.outcome?.difficulty;
  if (raw === undefined) return undefined;
  const d = ruleSystem(BOOK.system).checks.difficulty.parse(raw);
  if ("refusal" in d) throw new Error(`${s.id}: ${d.refusal}`);
  return d.label;
}

/** Stage 2: the player has acted and the check is called; they roll next. */
export function carryKickoff(s: EvalScenario, skill: string): string {
  const name = s.action.actor;
  const need = requirementOf(s);
  return [
    PREP,
    MIDGAME,
    "",
    ...situation(s),
    `- 上一拍${name}说：「${s.action.prose}」`,
    "",
    `你判定这一下需要检定，已经对${name}喊了「${skill}」检定${need ? `（${need}——引擎按证据定的）` : ""}（已登记为待掷，不用再喊）。现在 nominate ${name}（actor: ${HUMAN}）让他掷骰，看到结果后照常承接。`,
  ].join("\n");
}
