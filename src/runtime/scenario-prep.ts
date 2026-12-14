import type { Scenario } from "../domain/scenario.js";
import { checkScenario, type Violation } from "../domain/scenario-check.js";

/**
 * scenario-prep.ts — a 母本 written section by section (ADR-0017, #93).
 *
 * The prep agent fills the sections in any order and may rewrite any of them
 * as often as it likes — writing a scenario is drafting, not a one-way DAG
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
};

export type CheckReply =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly text: string; readonly violations: readonly Violation[] };

export class ScenarioPrep {
  private readonly draft: Partial<Record<SectionName, unknown>> = {};
  private checks = 0;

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
    const violations = checkScenario(s);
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
