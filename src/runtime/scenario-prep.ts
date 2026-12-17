import type { RuleSystem } from "../domain/campaign.js";
import type { Scenario, SystemSectionName } from "../domain/scenario.js";
import { checkScenario, type Violation } from "../domain/scenario-check.js";
import { ruleSystem, type BookSection } from "../rules/index.js";

/**
 * scenario-prep.ts — a 母本 written section by section (ADR-0017, #93).
 *
 * The prep agent fills the sections in any order and may rewrite any of them
 * as often as it likes. List sections (people, places, clues…) are written ONE
 * ITEM per call, upserted by id: a live run that wrote five NPCs in one go
 * came back with look-alike-character typos (泊位 → 泸位); short calls don't.
 * `render` gives the agent the whole draft to proofread before it finishes.
 * It may do this — writing a scenario is drafting, not a one-way DAG
 * like character creation. What it cannot do is finish a scenario the engine
 * rejects: `check` runs every rule of `scenario-check.ts` and `finish` only
 * succeeds with no violations. The agent gets the reasons and fixes them.
 *
 * A draft is of one rule system (#134): its book has that system's own
 * sections too (CoC: 恐怖时刻), and isn't finished without them.
 */

export type SectionName = Exclude<keyof Scenario, "system">;

/** The sections every book has, in the order the prompt suggests (truth
 *  first, then who, where, how found). */
const CORE: readonly Exclude<SectionName, SystemSectionName | "hooks">[] = [
  "title",
  "tone",
  "truth",
  "revelations",
  "npcs",
  "locations",
  "clues",
  "clocks",
  "proactive",
  "endings",
  "public",
  "opening",
];

/** A book of `system`'s sections, in the order the prompt suggests: the
 *  system's own (#134) come just before the endings. */
export function sectionsOf(system: RuleSystem): readonly SectionName[] {
  const own = (ruleSystem(system).books?.sections ?? []).map((s) => s.key);
  const at = CORE.indexOf("endings");
  return [...CORE.slice(0, at), ...own, ...CORE.slice(at)];
}

const LABEL: Record<Exclude<SectionName, SystemSectionName>, string> = {
  title: "标题",
  tone: "基调",
  truth: "真相",
  revelations: "结论",
  npcs: "人物",
  locations: "地点",
  clues: "线索",
  clocks: "时钟",
  proactive: "主动节点",
  endings: "结局",
  public: "公开部分",
  opening: "开场节点",
  hooks: "钩子",
};

/** A section as the agents read it (a system's own is named by its books). */
export function sectionLabel(system: RuleSystem, section: SectionName): string {
  if (section in LABEL) return LABEL[section as keyof typeof LABEL];
  return ruleSystem(system).books?.sections.find((s) => s.key === section)?.label ?? section;
}

/** Sections that are lists of id'd items, written one item at a time. */
export const LIST_SECTIONS = [
  "revelations",
  "npcs",
  "locations",
  "clues",
  "clocks",
  "proactive",
  "horror",
  "endings",
  // #95 — only the adaptation writes hooks (a 母本 has none, and they are not
  // required to finish one).
  "hooks",
] as const;
export type ListSection = (typeof LIST_SECTIONS)[number];
export type ListItem<K extends ListSection> = NonNullable<Scenario[K]>[number];

export type CheckReply =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly text: string; readonly violations: readonly Violation[] };

export class ScenarioPrep {
  private readonly draft: Partial<Record<SectionName, unknown>> = {};
  private checks = 0;
  /** The sections this book must have, in the suggested order. */
  readonly sections: readonly SectionName[];
  /** Its system's own sections, which the checker requires (#134). */
  private readonly required: readonly BookSection[];

  /**
   * @param system the book's rule system (#134).
   * @param from start from an existing scenario (#95: the campaign's copy of a
   *   母本, to adapt) instead of a blank draft.
   * @param check rules instead of {@link checkScenario} (#95: the
   *   adaptation's limits — it runs checkScenario itself).
   */
  constructor(
    readonly system: RuleSystem,
    private readonly opts: {
      readonly from?: Scenario;
      readonly check?: (s: Scenario) => Violation[];
    } = {},
  ) {
    this.sections = sectionsOf(system);
    this.required = ruleSystem(system).books?.sections ?? [];
    if (opts.from) {
      const { system: _system, ...sections } = opts.from;
      Object.assign(this.draft, sections);
    }
  }

  /** A section's name, as the agent reads it. */
  label(section: SectionName): string {
    return sectionLabel(this.system, section);
  }

  /** #104 — take over everything another draft has written (the truth
   *  tournament's winner becomes the shared draft). */
  adopt(other: ScenarioPrep): void {
    for (const k of Object.keys(this.draft) as SectionName[]) delete this.draft[k];
    Object.assign(this.draft, other.draft);
  }

  /** Write (or rewrite) one section. */
  write<K extends SectionName>(section: K, value: Scenario[K]): string {
    this.draft[section] = value;
    const missing = this.missing();
    return (
      `已写入「${this.label(section)}」。` +
      (missing.length > 0
        ? `还没写：${missing.map((s) => this.label(s)).join("、")}。`
        : "全部写齐，可以 check。")
    );
  }

  /** Add an item to a list section, or replace the one with the same id. */
  put<K extends ListSection>(section: K, item: ListItem<K>): string {
    const list = ((this.draft[section] as ListItem<K>[] | undefined) ?? []).filter(
      (x) => x.id !== item.id,
    );
    const replaced = list.length < ((this.draft[section] as unknown[] | undefined)?.length ?? 0);
    this.draft[section] = [...list, item];
    return `${replaced ? "已替换" : "已加入"}${this.label(section)}「${item.id}」（现有 ${list.length + 1} 条）。`;
  }

  /** Drop an item from a list section. */
  remove(section: ListSection, id: string): string {
    const list = (this.draft[section] as { id: string }[] | undefined) ?? [];
    if (!list.some((x) => x.id === id)) return `${this.label(section)}里没有「${id}」。`;
    this.draft[section] = list.filter((x) => x.id !== id);
    return `已删除${this.label(section)}「${id}」。`;
  }

  /** The whole draft as readable text, for the agent to proofread. */
  render(): string {
    return [...this.sections, "hooks" as const]
      .filter((k) => this.draft[k] !== undefined)
      .map((k) => `## ${this.label(k)}\n${JSON.stringify(this.draft[k], null, 1)}`)
      .join("\n\n");
  }

  missing(): SectionName[] {
    return this.sections.filter((s) => this.draft[s] === undefined);
  }

  /** How many times the engine was asked (the caller caps the fix loop). */
  get checkCount(): number {
    return this.checks;
  }

  /** The whole draft, once every section is written. */
  scenario(): Scenario | undefined {
    if (this.missing().length > 0) return undefined;
    return { system: this.system, ...(this.draft as Omit<Scenario, "system">) };
  }

  check(): CheckReply {
    this.checks += 1;
    const s = this.scenario();
    if (!s)
      return {
        ok: false,
        text: `还没写：${this.missing()
          .map((x) => this.label(x))
          .join("、")}。`,
        violations: [],
      };
    const violations = this.opts.check ? this.opts.check(s) : checkScenario(s, this.required);
    if (violations.length === 0) return { ok: true, text: "校验全部通过，可以 finish。" };
    return {
      ok: false,
      text:
        `校验没通过（${violations.length} 处），改对应的部分后再 check：\n` +
        violations.map((v, i) => `${i + 1}. [${v.rule}] ${v.message}`).join("\n"),
      violations,
    };
  }

  /** The finished scenario, or why not. */
  finish(): { ok: true; scenario: Scenario } | { ok: false; text: string } {
    const r = this.check();
    if (!r.ok) return { ok: false, text: r.text };
    return { ok: true, scenario: this.scenario()! };
  }
}
