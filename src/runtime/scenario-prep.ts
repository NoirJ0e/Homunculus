import type { Scenario } from "../domain/scenario.js";
import { checkScenario, type Violation } from "../domain/scenario-check.js";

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
 */

export type SectionName = Exclude<keyof Scenario, "system">;

/** The order the prompt suggests (truth first, then who, where, how found). */
export const SECTIONS: readonly SectionName[] = [
  "title",
  "tone",
  "truth",
  "revelations",
  "npcs",
  "locations",
  "clues",
  "clocks",
  "proactive",
  "horror",
  "endings",
  "public",
  "opening",
];

const LABEL: Record<SectionName, string> = {
  title: "标题",
  tone: "基调",
  truth: "真相",
  revelations: "结论",
  npcs: "人物",
  locations: "地点",
  clues: "线索",
  clocks: "时钟",
  proactive: "主动节点",
  horror: "恐怖时刻",
  endings: "结局",
  public: "公开部分",
  opening: "开场节点",
  hooks: "钩子",
};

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

  /**
   * @param from start from an existing scenario (#95: the campaign's copy of a
   *   母本, to adapt) instead of a blank draft.
   * @param extraCheck more rules than {@link checkScenario} (#95: the
   *   adaptation's limits — it runs checkScenario itself).
   */
  constructor(
    private readonly opts: {
      readonly from?: Scenario;
      readonly check?: (s: Scenario) => Violation[];
    } = {},
  ) {
    if (opts.from) {
      const { system: _system, ...sections } = opts.from;
      Object.assign(this.draft, sections);
    }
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
      `已写入「${LABEL[section]}」。` +
      (missing.length > 0
        ? `还没写：${missing.map((s) => LABEL[s]).join("、")}。`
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
    return `${replaced ? "已替换" : "已加入"}${LABEL[section]}「${item.id}」（现有 ${list.length + 1} 条）。`;
  }

  /** Drop an item from a list section. */
  remove(section: ListSection, id: string): string {
    const list = (this.draft[section] as { id: string }[] | undefined) ?? [];
    if (!list.some((x) => x.id === id)) return `${LABEL[section]}里没有「${id}」。`;
    this.draft[section] = list.filter((x) => x.id !== id);
    return `已删除${LABEL[section]}「${id}」。`;
  }

  /** The whole draft as readable text, for the agent to proofread. */
  render(): string {
    return [...SECTIONS, "hooks" as const]
      .filter((k) => this.draft[k] !== undefined)
      .map((k) => `## ${LABEL[k]}\n${JSON.stringify(this.draft[k], null, 1)}`)
      .join("\n\n");
  }

  missing(): SectionName[] {
    return SECTIONS.filter((s) => this.draft[s] === undefined);
  }

  /** How many times the engine was asked (the caller caps the fix loop). */
  get checkCount(): number {
    return this.checks;
  }

  /** The whole draft, once every section is written. */
  scenario(): Scenario | undefined {
    if (this.missing().length > 0) return undefined;
    return { system: "coc7", ...(this.draft as Omit<Scenario, "system">) };
  }

  check(): CheckReply {
    this.checks += 1;
    const s = this.scenario();
    if (!s)
      return {
        ok: false,
        text: `还没写：${this.missing()
          .map((x) => LABEL[x])
          .join("、")}。`,
        violations: [],
      };
    const violations = (this.opts.check ?? checkScenario)(s);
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
