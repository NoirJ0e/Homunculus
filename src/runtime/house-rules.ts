import type { CampaignHouseRule, RuleSystem } from "../domain/campaign.js";
import {
  visibleTo,
  type HouseRuleEntry,
  type HouseRuleRevision,
  type HouseRuleStore,
  type HouseRuleText,
} from "../ports/house-rule-store.js";
import type { Visibility } from "../ports/scenario-store.js";
import { isRuleSystem, ruleSystem } from "../rules/index.js";
import {
  MECHANICAL_HOUSE_RULES,
  mechanicalRule,
  type MechanicalHouseRule,
} from "../rules/house/index.js";

/**
 * house-rules.ts — the 「村规」 page's actions (ADR-0022 #146): write a 文字村规,
 * edit it (a new version; the earlier ones stay), make it private or public.
 * What the page sends is untrusted: it is checked here, and a refusal says why
 * in words the page shows as is. Only a rule's owner may change it; someone
 * else's private rule is, to everyone else, not there.
 */

/** Longest name / texts a rule may have (they all go into prompts, #147). */
export const HOUSE_RULE_LIMITS = { label: 40, dm: 4000, part: 2000, note: 200 } as const;

export type HouseRuleOutcome =
  | { readonly ok: true; readonly rule: HouseRuleEntry }
  | {
      readonly ok: false;
      /** invalid: what was sent won't do; missing: no such rule (for this
       *  player); not-yours: theirs to see, not to change. */
      readonly why: "invalid" | "missing" | "not-yours";
      readonly reason: string;
    };

/** The rules a campaign enables (#147), copied — or why not. */
export type HouseRulePick =
  | { readonly ok: true; readonly rules: readonly CampaignHouseRule[] }
  | { readonly ok: false; readonly reason: string };

/** Most rules one campaign may enable (they all go into its prompts). */
export const MAX_ENABLED_HOUSE_RULES = 10;

/** The rule ids a command carries (`a,b,c`; empty = none). */
export const parseRuleIds = (raw: string | undefined): string[] => [
  ...new Set(
    (raw ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  ),
];

/** A rule on the list: a 文字村规, or (#140) a 机制村规 — written in code,
 *  everyone's, no one's to edit. */
export type ListedHouseRule = HouseRuleEntry & { readonly mechanical?: true };

/** A 机制村规 as the list shows it (ADR-0022 #140): public, owned by no player. */
const listed = (m: MechanicalHouseRule): ListedHouseRule => ({
  id: m.id,
  label: m.label,
  systems: m.systems,
  ownerId: "",
  visibility: "public",
  createdAt: "",
  version: m.version,
  updatedAt: "",
  text: m.text,
  mechanical: true,
});

export interface HouseRules {
  /** The rules `player` can see: their own and the public ones, newest
   *  first; then the 机制村规 (#140). */
  list(player: string): ListedHouseRule[];
  /**
   * ADR-0022 #147 — the rules `player` enables for a campaign of `system`:
   * each one they can see and that applies to the system, copied as its
   * current version (later edits don't reach the campaign). Any id that isn't
   * one is refused with the reason — never silently dropped.
   */
  enable(player: string, system: RuleSystem, ids: readonly string[]): HouseRulePick;
  /**
   * ADR-0022 #148 — of the 村规 a book recommends (`ids`), the ones `player`
   * can see that apply to the book's `system`, as they now stand. The rest are
   * left out without a word: someone else's private rule is, to this player,
   * not there — not even its name.
   */
  recommended(player: string, system: RuleSystem, ids: readonly string[]): HouseRuleEntry[];
  create(player: string, raw: unknown): HouseRuleOutcome;
  revise(player: string, id: string, raw: unknown): HouseRuleOutcome;
  setVisibility(player: string, id: string, raw: unknown): HouseRuleOutcome;
}

export interface HouseRulesDeps {
  readonly store: HouseRuleStore;
  readonly newId: () => string;
  readonly now: () => Date;
}

const invalid = (reason: string): HouseRuleOutcome => ({ ok: false, why: "invalid", reason });

/** A rule as sent from the page, checked: its name, systems and texts. */
function parseRevision(raw: unknown): HouseRuleRevision | string {
  const body = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const str = (k: string) => (typeof body[k] === "string" ? (body[k] as string).trim() : "");
  const L = HOUSE_RULE_LIMITS;
  const label = str("label");
  if (!label) return "村规要有个名字。";
  if (label.length > L.label) return `名字最多 ${L.label} 个字。`;
  const sent = Array.isArray(body["systems"]) ? (body["systems"] as unknown[]) : [];
  if (sent.length === 0) return "至少选一个适用的规则系统。";
  const unknown = sent.filter((s) => typeof s !== "string" || !isRuleSystem(s));
  if (unknown.length > 0) return `不认识的规则系统：${unknown.map(String).join("、")}。`;
  const systems = [...new Set(sent as RuleSystem[])];
  const dm = str("dm");
  if (!dm) return "给 DM 的规则文字不能空着。";
  if (dm.length > L.dm) return `给 DM 的规则文字最多 ${L.dm} 字。`;
  const npc = str("npc");
  if (npc.length > L.part) return `给 NPC 扮演者的文字最多 ${L.part} 字。`;
  const chargen = str("chargen");
  if (chargen.length > L.part) return `给开卡向导的文字最多 ${L.part} 字。`;
  const note = str("note");
  if (note.length > L.note) return `改动说明最多 ${L.note} 字。`;
  const text: HouseRuleText = { dm, ...(npc && { npc }), ...(chargen && { chargen }) };
  return { label, systems, text, ...(note && { note }) };
}

const sameText = (a: HouseRuleText, b: HouseRuleText) =>
  a.dm === b.dm && a.npc === b.npc && a.chargen === b.chargen;

export function createHouseRules(deps: HouseRulesDeps): HouseRules {
  const { store } = deps;
  /** The rule `player` may change, or why not. */
  const own = (player: string, id: string): HouseRuleEntry | HouseRuleOutcome => {
    const rule = store.get(id);
    if (!rule || !visibleTo(rule, player))
      return { ok: false, why: "missing", reason: "没有这条村规。" };
    if (rule.ownerId !== player)
      return { ok: false, why: "not-yours", reason: "只有写这条村规的人能改它。" };
    return rule;
  };
  return {
    list: (player) => [...store.list(player), ...MECHANICAL_HOUSE_RULES.map(listed)],
    enable(player, system, ids) {
      if (ids.length > MAX_ENABLED_HOUSE_RULES)
        return { ok: false, reason: `一团最多启用 ${MAX_ENABLED_HOUSE_RULES} 条村规。` };
      const rules: CampaignHouseRule[] = [];
      for (const id of ids) {
        // #140 — a 机制村规: its text, and which module does the rest.
        const m = mechanicalRule(id);
        const rule = m ? listed(m) : store.get(id);
        // Someone else's private rule is, to this player, not there.
        if (!rule || !visibleTo(rule, player))
          return { ok: false, reason: `没有这条村规：${id}。` };
        if (!rule.systems.includes(system))
          return {
            ok: false,
            reason: `「${rule.label}」不适用于${ruleSystem(system).shortLabel}的团。`,
          };
        rules.push({
          id: rule.id,
          version: rule.version,
          label: rule.label,
          text: rule.text,
          ...(m && { mechanical: true as const }),
        });
      }
      return { ok: true, rules };
    },
    // A book may recommend a built-in mechanical rule too (#140 × #148).
    recommended: (player, system, ids) =>
      ids.flatMap((id) => {
        const m = mechanicalRule(id);
        if (m) return m.systems.includes(system) ? [listed(m)] : [];
        const rule = store.get(id);
        return rule && visibleTo(rule, player) && rule.systems.includes(system) ? [rule] : [];
      }),
    create(player, raw) {
      const r = parseRevision(raw);
      if (typeof r === "string") return invalid(r);
      const rule = store.add(
        {
          id: deps.newId(),
          label: r.label,
          systems: r.systems,
          ownerId: player,
          visibility: "private",
          createdAt: deps.now().toISOString(),
        },
        { text: r.text },
      );
      return { ok: true, rule };
    },
    revise(player, id, raw) {
      const rule = own(player, id);
      if ("ok" in rule) return rule;
      const r = parseRevision(raw);
      if (typeof r === "string") return invalid(r);
      const unchanged =
        r.label === rule.label &&
        r.systems.join() === rule.systems.join() &&
        sameText(r.text, rule.text);
      if (unchanged) return invalid("没有改动，没存新版本。");
      return { ok: true, rule: store.revise(id, r) };
    },
    setVisibility(player, id, raw) {
      const rule = own(player, id);
      if ("ok" in rule) return rule;
      const v = (raw as { visibility?: unknown } | null)?.visibility;
      if (v !== "public" && v !== "private") return invalid("可见范围只能是私人或公共。");
      return { ok: true, rule: store.setVisibility(id, v as Visibility) };
    },
  };
}
