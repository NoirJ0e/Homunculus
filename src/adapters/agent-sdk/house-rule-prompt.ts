import type { CampaignHouseRule } from "../../domain/campaign.js";

/**
 * house-rule-prompt.ts — the table's own 文字村规 in its prompts (ADR-0022
 * #147). Each rule the campaign enabled adds its text for that prompt — the
 * DM's, the agent-played characters' (npc), the card assistant's (chargen) —
 * under one clearly headed section that says they are this table's rules and
 * win where they disagree with the defaults. A rule with no text for a prompt
 * adds nothing there; no rules, no section: the prompt stays as it was.
 */
export type HouseRulePart = "dm" | "npc" | "chargen";

const INTRO: Record<HouseRulePart, string> = {
  dm: "这一桌开团时约定了下面这些村规——这张桌子自己的规矩，玩家都知道。主持时照着做；和上面的默认做法冲突时，以村规为准。",
  npc: "这一桌约定了下面这些村规——这张桌子自己的规矩。扮演时照着做；和上面的规矩冲突时，以村规为准。",
  chargen:
    "这一团约定了下面这些村规——这张桌子自己的规矩。开卡时照着做；和上面的说明冲突时，以村规为准（工具会拒绝的事，村规也改不了）。",
};

/** The section's lines (none when no enabled rule has text for this prompt). */
export function houseRulesSection(
  rules: readonly CampaignHouseRule[] | undefined,
  part: HouseRulePart,
): readonly string[] {
  const own = (rules ?? []).flatMap((r) => {
    const text = r.text[part]?.trim();
    return text ? [{ label: r.label, text }] : [];
  });
  if (own.length === 0) return [];
  return ["## 本团村规", INTRO[part], ...own.flatMap((r) => ["", `### ${r.label}`, r.text])];
}

/** `prompt` with the section after it; unchanged when there is none. */
export function withHouseRules(
  prompt: string,
  rules: readonly CampaignHouseRule[] | undefined,
  part: HouseRulePart,
): string {
  const section = houseRulesSection(rules, part);
  return section.length === 0 ? prompt : [prompt, "", ...section].join("\n");
}
