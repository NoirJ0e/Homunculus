import { z } from "zod";
import type { Coc7Sheet } from "../../domain/sheet.js";
import { findSkill, type SkillEntry } from "../../domain/skills.js";
import { COC7_SKILLS } from "./skills.js";
import {
  action,
  checkPersona,
  PERSONA_CHANGES,
  PERSONA_PARAMS,
  personaSection,
  refuse,
  type RefusedReply,
} from "../chargen-kit.js";
import type {
  ChargenAction,
  ChargenMode,
  ChargenSnapshot,
  PersonaDraft,
  StageReply,
  StagedChargen,
} from "../types.js";

/**
 * chargen.ts — a CoC7 investigator built in one-way STAGES (#82; moved into
 * the rule system and made the generic {@link StagedChargen}, #132).
 *
 * Character creation is a DAG: each 加点 stage offers mutually exclusive paths,
 * and once a path is taken the stage locks — there is no going back. The
 * engine (not the prompt) enforces this; the card-creation agent drives it
 * through tools and gets a plain-language refusal for any illegal move.
 *
 *   ① draft persona   — who they are first: name, background, temperament,
 *                        goals, voice. The numbers then have something to serve.
 *   ② characteristics — EITHER roll (up to 3 times, then choose one version)
 *                        OR assign by point-buy. Rolling once forbids assigning.
 *   ③ skills          — one allocation: occupation points (EDU×4) on ≤8
 *                        occupation skills + 信用评级, interest points (INT×2) on any.
 *   ④ revise persona  — optional, once: reconcile the persona with what the
 *                        numbers turned out to be (the numbers stay locked).
 *   ⑤ finish
 *
 * Two drivers (#84): the AI-teammate agent ("agent", the strict order above —
 * it needs the rails) and a human player with the open-card assistant
 * ("player"): numbers may come before the persona, the persona and the skill
 * allocation stay editable until the card is submitted. Only the dice are
 * one-way for both — rolled characteristics can't be traded for point-buy, a
 * chosen version can't be re-rolled.
 *
 * Rules are the CoC 7e rulebook's (rolls: 3D6×5 / (2D6+6)×5; point-buy 460,
 * 15–90 each) — a sane standard build, not every optional rule. Randomness is
 * injected so tests are deterministic.
 */

/** The eight characteristics, by their zh names (what sheets are keyed by). */
const ROLL_3D6 = ["力量", "体质", "敏捷", "外貌", "意志"] as const;
const ROLL_2D6_6 = ["体型", "智力", "教育"] as const;
export const CHARACTERISTICS = [...ROLL_3D6, ...ROLL_2D6_6] as const;
export type Characteristics = Readonly<Record<(typeof CHARACTERISTICS)[number], number>>;

export const MAX_ROLLS = 3;
export const POINT_BUY_TOTAL = 460;
const MAX_OCCUPATION_SKILLS = 8;
/** A starting skill's ceiling (base + points). */
export const SKILL_CAP = 90;

/** API property names must be ASCII: the tools take abbreviations, the state
 *  machine keeps the zh names sheets are keyed by. */
const CHAR_KEYS = {
  str: "力量",
  con: "体质",
  dex: "敏捷",
  app: "外貌",
  pow: "意志",
  siz: "体型",
  int: "智力",
  edu: "教育",
} as const;

/** Where a CoC7 card stands, in its own terms (the page gets the generic
 *  {@link ChargenSnapshot} rendered from it). */
export interface Coc7ChargenState {
  readonly persona?: PersonaDraft;
  /** Rolled versions so far (the roll path), 1-based in the UI. */
  readonly rolls: readonly Characteristics[];
  readonly rollsLeft: number;
  /** Which characteristics path was taken, once one was. */
  readonly path?: "roll" | "assign";
  readonly characteristics?: Characteristics;
  readonly luck?: number;
  readonly sanity?: number;
  readonly budgets?: { readonly occupation: number; readonly interest: number };
  readonly occupation?: string;
  readonly skills?: Readonly<Record<string, number>>;
  /** What is still missing before the card can be submitted (empty = done). */
  readonly missing: readonly string[];
}

export class Coc7Chargen implements StagedChargen {
  private rolls: Characteristics[] = [];
  private characteristics: Characteristics | undefined;
  private luck: number | undefined;
  private skills: Record<string, number> | undefined;
  private occupation: string | undefined;
  private persona: PersonaDraft | undefined;
  private revised = false;
  private assigned = false;

  readonly actions: readonly ChargenAction[];

  /** @param rng uniform in [0, 1) */
  constructor(
    private readonly rng: () => number,
    private readonly mode: ChargenMode = "agent",
  ) {
    this.actions = coc7Actions(this, mode);
  }

  private d6(): number {
    return 1 + Math.floor(this.rng() * 6);
  }

  // ── ① characteristics ───────────────────────────────────────────────────

  private needPersona(): RefusedReply | undefined {
    if (this.mode === "player" || this.persona) return undefined;
    return refuse("先用 draft_persona 写出人设，再定数值。");
  }

  rollCharacteristics(): StageReply {
    const gate = this.needPersona();
    if (gate) return gate;
    if (this.characteristics) return refuse("属性已经落定，不能再掷。");
    if (this.rolls.length >= MAX_ROLLS) return refuse(`已经掷满 ${MAX_ROLLS} 次，请从中选定一版。`);
    const set = {} as Record<(typeof CHARACTERISTICS)[number], number>;
    for (const k of ROLL_3D6) set[k] = (this.d6() + this.d6() + this.d6()) * 5;
    for (const k of ROLL_2D6_6) set[k] = (this.d6() + this.d6() + 6) * 5;
    this.rolls.push(set);
    const n = this.rolls.length;
    const left = MAX_ROLLS - n;
    return {
      ok: true,
      text:
        `第 ${n} 版：${formatChars(set)}（总和 ${sum(set)}）。` +
        (left > 0 ? `还可以再掷 ${left} 次，或选定其中一版。` : "已掷满，请选定其中一版。"),
    };
  }

  chooseCharacteristics(version: number): StageReply {
    const gate = this.needPersona();
    if (gate) return gate;
    if (this.characteristics) return refuse("属性已经落定。");
    const picked = this.rolls[version - 1];
    if (picked === undefined)
      return refuse(
        this.rolls.length === 0
          ? "还没有掷过属性。"
          : `没有第 ${version} 版，可选 1–${this.rolls.length}。`,
      );
    return this.commit(picked);
  }

  assignCharacteristics(values: Readonly<Record<string, number>>): StageReply {
    const gate = this.needPersona();
    if (gate) return gate;
    if (this.characteristics) return refuse("属性已经落定。");
    if (this.rolls.length > 0)
      return refuse("已经走了掷骰这条路，不能再手动指定；请从掷出的版本里选。");
    const missing = CHARACTERISTICS.filter((k) => typeof values[k] !== "number");
    if (missing.length > 0) return refuse(`缺少属性：${missing.join("、")}。`);
    const extra = Object.keys(values).filter(
      (k) => !(CHARACTERISTICS as readonly string[]).includes(k),
    );
    if (extra.length > 0)
      return refuse(`未知属性：${extra.join("、")}（只认 ${CHARACTERISTICS.join("、")}）。`);
    const set = Object.fromEntries(CHARACTERISTICS.map((k) => [k, values[k]!])) as Characteristics;
    const bad = CHARACTERISTICS.filter((k) => {
      const v = set[k];
      const min = (ROLL_2D6_6 as readonly string[]).includes(k) ? 40 : 15;
      return !Number.isInteger(v) || v < min || v > 90 || v % 5 !== 0;
    });
    if (bad.length > 0)
      return refuse(
        `${bad.join("、")} 不合规：每项须为 5 的倍数，力量/体质/敏捷/外貌/意志 15–90，体型/智力/教育 40–90。`,
      );
    if (sum(set) !== POINT_BUY_TOTAL)
      return refuse(`点数购买总和须为 ${POINT_BUY_TOTAL}，当前 ${sum(set)}。`);
    this.assigned = true;
    return this.commit(set);
  }

  private commit(set: Characteristics): StageReply {
    this.characteristics = set;
    this.luck = (this.d6() + this.d6() + this.d6()) * 5;
    return {
      ok: true,
      text:
        `属性落定：${formatChars(set)}。幸运（引擎投）${this.luck}，理智 ${set.意志}。` +
        `技能点：职业点 ${set.教育 * 4}（教育×4），兴趣点 ${set.智力 * 2}（智力×2）。下一步分配技能。`,
    };
  }

  // ── ② skills ────────────────────────────────────────────────────────────

  allocateSkills(input: {
    readonly occupation: string;
    readonly occupationSkills: Readonly<Record<string, number>>;
    readonly interestSkills: Readonly<Record<string, number>>;
  }): StageReply {
    const chars = this.characteristics;
    if (!chars) return refuse("先完成属性阶段（掷骰选版，或手动指定）。");
    if (this.skills && this.mode === "agent") return refuse("技能已经分配过，不能重来。");
    if (!input.occupation.trim()) return refuse("缺少职业名。");

    const resolve = (table: Readonly<Record<string, number>>) => {
      const out: [SkillEntry, number][] = [];
      const unknown: string[] = [];
      for (const [name, pts] of Object.entries(table)) {
        const e = findSkill(COC7_SKILLS, name);
        if (!e || e.kind !== "skill") unknown.push(name);
        else out.push([e, pts]);
      }
      return { out, unknown };
    };
    const occ = resolve(input.occupationSkills);
    const int = resolve(input.interestSkills);
    const unknown = [...occ.unknown, ...int.unknown];
    if (unknown.length > 0)
      return refuse(`不认识的技能：${unknown.join("、")}。只能用标准技能名：${skillNames()}。`);

    const all = [...occ.out, ...int.out];
    if (all.some(([, p]) => !Number.isInteger(p) || p < 0)) return refuse("加点须为非负整数。");
    if (all.some(([e]) => e.id === "cthulhu_mythos")) return refuse("克苏鲁神话不能在开卡时加点。");
    const occNonCredit = occ.out.filter(([e]) => e.id !== "credit_rating");
    if (occNonCredit.length > MAX_OCCUPATION_SKILLS)
      return refuse(
        `职业技能最多 ${MAX_OCCUPATION_SKILLS} 项（信用评级另计），当前 ${occNonCredit.length} 项。`,
      );

    const occBudget = chars.教育 * 4;
    const intBudget = chars.智力 * 2;
    const occSpent = occ.out.reduce((a, [, p]) => a + p, 0);
    const intSpent = int.out.reduce((a, [, p]) => a + p, 0);
    if (occSpent > occBudget) return refuse(`职业点超支：${occSpent}/${occBudget}。`);
    if (intSpent > intBudget) return refuse(`兴趣点超支：${intSpent}/${intBudget}。`);

    const values: Record<string, number> = {};
    for (const [e, p] of all) {
      const base = typeof e.base === "function" ? e.base(chars) : (e.base ?? 0);
      values[e.zh] = (values[e.zh] ?? base) + p;
    }
    const over = Object.entries(values).filter(([, v]) => v > SKILL_CAP);
    if (over.length > 0)
      return refuse(
        `超过开卡上限 ${SKILL_CAP}（基础值 + 加点）：${over.map(([k, v]) => `${k} ${v}`).join("、")}。`,
      );

    this.skills = values;
    this.occupation = input.occupation.trim();
    const unspent = occBudget - occSpent + (intBudget - intSpent);
    return {
      ok: true,
      text:
        `技能落定（${this.occupation}）：${Object.entries(values)
          .map(([k, v]) => `${k} ${v}`)
          .join("、")}。` +
        (unspent > 0 ? `未用完的 ${unspent} 点作废。` : "") +
        (this.mode === "agent"
          ? "数值已全部锁定。如果人设和数值对不上，可以用 revise_persona 修一次人设；之后调用 finish 定稿。"
          : "提交审卡前还可以重新分配。"),
    };
  }

  // ── ① / ④ persona ───────────────────────────────────────────────────────

  draftPersona(p: PersonaDraft): StageReply {
    if (this.persona && this.mode === "agent")
      return refuse("人设初稿已经写过了；数值定完后可以用 revise_persona 修一次。");
    const checked = checkPersona(p);
    if (!checked.ok) return checked;
    this.persona = checked.persona;
    return {
      ok: true,
      text:
        this.mode === "agent" || !this.characteristics
          ? `人设：${this.persona.name}。下一步定属性（掷骰或手动指定，二选一）。`
          : `人设：${this.persona.name}。`,
    };
  }

  revisePersona(changes: {
    readonly [K in keyof PersonaDraft]?: PersonaDraft[K] | undefined;
  }): StageReply {
    if (!this.persona) return refuse("还没有人设初稿。");
    if (!this.skills) return refuse("数值（属性和技能）定完之后才能修人设。");
    if (this.revised) return refuse("人设只能修一次，已经修过了。");
    const defined = Object.fromEntries(
      Object.entries(changes).filter(([, v]) => v !== undefined),
    ) as Partial<PersonaDraft>;
    const checked = checkPersona({ ...this.persona, ...defined });
    if (!checked.ok) return checked;
    this.persona = checked.persona;
    this.revised = true;
    return {
      ok: true,
      text: `人设已修订（${Object.keys(defined).join("、") || "无改动"}）。调用 finish 定稿。`,
    };
  }

  /**
   * A finished card brought back to life (#88, a vault card seated at a
   * campaign): the characteristics and luck are locked as they were; persona
   * and skills can still be changed by a player-mode builder. A re-allocation
   * starts from the full budgets (the card keeps final values, not points).
   */
  static restore(
    rng: () => number,
    card: { readonly persona: PersonaDraft; readonly sheet: Coc7Sheet },
  ): Coc7Chargen {
    const c = new Coc7Chargen(rng, "player");
    const attrs = card.sheet.attributes ?? {};
    c.characteristics = Object.fromEntries(
      CHARACTERISTICS.map((k) => [k, attrs[k] ?? 0]),
    ) as Characteristics;
    c.luck = card.sheet.luck ?? 50;
    c.persona = card.persona;
    c.occupation = card.sheet.occupation ?? "调查员";
    c.skills = { ...card.sheet.skills };
    return c;
  }

  // ── the player's panel ──────────────────────────────────────────────────

  /** The player's dice (#84): 「掷属性」 (`roll`) and 「选第 N 版」 (`choose`,
   *  arg = the version). */
  panel(action: string, arg?: string): StageReply {
    if (action === "roll") return this.rollCharacteristics();
    if (action === "choose") return this.chooseCharacteristics(Number(arg));
    return refuse("面板上没有这个按钮。");
  }

  /** Where the card stands, in CoC7's own terms. */
  state(): Coc7ChargenState {
    const chars = this.characteristics;
    return {
      ...(this.persona && { persona: this.persona }),
      rolls: [...this.rolls],
      rollsLeft: this.characteristics || this.assigned ? 0 : MAX_ROLLS - this.rolls.length,
      ...(this.assigned
        ? { path: "assign" as const }
        : this.rolls.length > 0 && { path: "roll" as const }),
      ...(chars && {
        characteristics: chars,
        luck: this.luck!,
        sanity: chars.意志,
        budgets: { occupation: chars.教育 * 4, interest: chars.智力 * 2 },
      }),
      ...(this.occupation && { occupation: this.occupation }),
      ...(this.skills && { skills: { ...this.skills } }),
      missing: this.missing(),
    };
  }

  /** The card as the panel shows it: persona, characteristics, skills; the
   *  dice while the characteristics are still open (rolled versions to pick
   *  from, the roll button, the point-buy hint). */
  snapshot(): ChargenSnapshot {
    const s = this.state();
    const chars = s.characteristics;
    const choosing = !chars && s.path !== "assign";
    return {
      ...(s.persona && { persona: s.persona }),
      title: s.persona?.name ?? "未命名调查员",
      ...(s.occupation && { headline: s.occupation }),
      sections: [
        personaSection(s.persona),
        ...(chars
          ? [
              {
                label: "属性",
                lines: [
                  charLine(chars),
                  `幸运 ${s.luck} · 理智 ${s.sanity}` +
                    (s.budgets
                      ? ` · 职业点 ${s.budgets.occupation} · 兴趣点 ${s.budgets.interest}`
                      : ""),
                ],
              },
            ]
          : []),
        ...(s.skills && Object.keys(s.skills).length > 0
          ? [
              {
                label: "技能",
                lines: [
                  Object.entries(s.skills)
                    .map(([k, v]) => `${k} ${v}`)
                    .join(" · "),
                ],
              },
            ]
          : []),
      ],
      candidates: choosing
        ? s.rolls.map((r, i) => ({
            label: `第 ${i + 1} 版`,
            note: `总和 ${sum(r)}`,
            summary: charLine(r),
            choose: { action: "choose", arg: String(i + 1), label: `选第 ${i + 1} 版` },
          }))
        : [],
      buttons:
        choosing && s.rollsLeft > 0
          ? [{ action: "roll", label: `掷属性（还剩 ${s.rollsLeft} 次）` }]
          : [],
      hints:
        choosing && s.rolls.length === 0
          ? [`不想掷骰的话，可以让向导帮你手动分配属性（总和 ${POINT_BUY_TOTAL}）。`]
          : [],
      missing: s.missing,
    };
  }

  missing(): string[] {
    return [
      !this.persona && "人设",
      !this.characteristics && "属性",
      !this.skills && "技能",
    ].filter((m): m is string => typeof m === "string");
  }

  // ── ④ finish ────────────────────────────────────────────────────────────

  /** The finished card, or what is still missing. */
  finish():
    | { readonly ok: true; readonly persona: PersonaDraft; readonly sheet: Coc7Sheet }
    | { readonly ok: false; readonly reason: string } {
    const missing = this.missing();
    if (missing.length > 0) return { ok: false, reason: `还没完成：${missing.join("、")}。` };
    const chars = this.characteristics!;
    return {
      ok: true,
      persona: this.persona!,
      sheet: {
        system: "coc7",
        occupation: this.occupation!,
        attributes: { ...chars },
        skills: { ...this.skills! },
        sanity: chars.意志,
        luck: this.luck!,
      },
    };
  }
}

/**
 * The assistant's tools (#82 / #84). An AI teammate's agent walks every stage
 * itself; a player's assistant only writes down what the player confirmed —
 * the dice (roll / choose) are the player's own buttons, and a player simply
 * re-drafts the persona instead of the agent's one revision.
 */
function coc7Actions(c: Coc7Chargen, mode: ChargenMode): ChargenAction[] {
  const agent = mode === "agent";
  const pts = z.record(z.string(), z.number().int());
  const chars = Object.fromEntries(
    Object.keys(CHAR_KEYS).map((k) => [k, z.number().int()]),
  ) as Record<keyof typeof CHAR_KEYS, z.ZodNumber>;
  const pointBuy = `str 力量、con 体质、dex 敏捷、app 外貌、pow 意志、siz 体型、int 智力、edu 教育；总和 ${POINT_BUY_TOTAL}，每项 5 的倍数，力量/体质/敏捷/外貌/意志 15–90，体型/智力/教育 40–90。`;
  const skills = `occupation=职业名；occupationSkills=职业技能→职业点（最多 ${MAX_OCCUPATION_SKILLS} 项 + 信用评级，合计 ≤ 教育×4）；interestSkills=任意技能→兴趣点（合计 ≤ 智力×2）。填的是加点，不是最终值。`;
  return [
    action({
      name: "draft_persona",
      description: agent
        ? "第一步·人设初稿：先写出这个人是谁（名字、背景、性格、长期目标、说话方式），之后的加点围绕它来做。与具体剧情无关、贴合年代与题材。只能写一次。"
        : "写下（或整版覆盖）玩家确认过的人设：名字、背景、性格、长期目标、说话方式。随时可以再调来改，玩家改主意就再写一版。",
      params: PERSONA_PARAMS,
      run: (a) => c.draftPersona(a),
    }),
    action({
      name: "roll_characteristics",
      description: `属性阶段·掷骰：按规则掷一版完整属性（最多 ${MAX_ROLLS} 次）。掷过就不能再手动指定；之后用 choose_characteristics 选定一版。`,
      params: {},
      agentOnly: true,
      run: () => c.rollCharacteristics(),
    }),
    action({
      name: "choose_characteristics",
      description: "属性阶段·选定：从已掷出的版本里选一版（1 起），落定后属性阶段锁死。",
      params: { version: z.number().int() },
      agentOnly: true,
      run: (a) => c.chooseCharacteristics(a.version),
    }),
    action({
      name: "assign_characteristics",
      description: agent
        ? `属性阶段·手动指定（点数购买）：八项属性一次给齐——${pointBuy}只能在没掷过骰时使用，落定后锁死。`
        : `玩家选择手动指定属性（点数购买）时，把玩家确认过的八项属性一次写下：${pointBuy}玩家掷过骰就不能用；写下后锁死。`,
      params: chars,
      run: (a) =>
        c.assignCharacteristics(
          Object.fromEntries(
            Object.entries(a).map(([k, v]) => [CHAR_KEYS[k as keyof typeof CHAR_KEYS], v]),
          ),
        ),
    }),
    action({
      name: "allocate_skills",
      description: agent
        ? `技能阶段（只能调一次）：${skills}`
        : `把玩家确认过的技能分配写下（属性定了之后）：${skills}再调一次就整版替换。`,
      params: { occupation: z.string(), occupationSkills: pts, interestSkills: pts },
      run: (a) => c.allocateSkills(a),
    }),
    action({
      name: "revise_persona",
      description:
        "数值定完后·修人设（可选，只能一次）：让人设和最终数值对得上。只传要改的字段，没传的保持不变。数值不能再改。",
      params: PERSONA_CHANGES,
      agentOnly: true,
      run: (a) => c.revisePersona(a),
    }),
  ];
}

/** The panel's order (body first, then mind), not the rolling order. */
const PANEL_ORDER = ["力量", "体质", "体型", "敏捷", "外貌", "智力", "意志", "教育"] as const;

/** One characteristic set as compact "力量 55 · 体质 60 …". */
const charLine = (set: Characteristics) => PANEL_ORDER.map((k) => `${k} ${set[k]}`).join(" · ");

function sum(set: Characteristics): number {
  return CHARACTERISTICS.reduce((a, k) => a + set[k], 0);
}

function formatChars(set: Characteristics): string {
  return CHARACTERISTICS.map((k) => `${k} ${set[k]}`).join("、");
}

/** Standard CoC7 skill names (excluding characteristics / SAN / luck). */
export function skillNames(): string {
  return COC7_SKILLS.filter((e) => e.kind === "skill")
    .map((e) => e.zh)
    .join("、");
}
