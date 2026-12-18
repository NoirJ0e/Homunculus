import type { HouseRuleEntry } from "../../ports/house-rule-store.js";
import type { HouseRuleOutcome, HouseRules, ListedHouseRule } from "../../runtime/house-rules.js";
import { ruleSystem } from "../../rules/index.js";
import type { HouseRuleReply, HouseRuleView } from "./protocol.js";
import type { HouseRulesApi } from "./server.js";

/** A house rule as `player`'s 村规 page gets it (ADR-0022 #146). */
export function houseRuleView(r: HouseRuleEntry | ListedHouseRule, player: string): HouseRuleView {
  return {
    id: r.id,
    label: r.label,
    systems: r.systems.map((s) => ({ id: s, label: ruleSystem(s).shortLabel })),
    version: r.version,
    updatedAt: r.updatedAt,
    visibility: r.visibility,
    mine: r.ownerId === player,
    text: r.text,
    ...(r.note !== undefined && { note: r.note }),
    ...("mechanical" in r && r.mechanical && { mechanical: true }),
  };
}

const STATUS = { invalid: 400, "not-yours": 403, missing: 404 } as const;

/** The 村规 routes over the runtime's actions: views in, refusals as statuses. */
export function houseRulesApi(rules: HouseRules): HouseRulesApi {
  const reply = (player: string, o: HouseRuleOutcome): HouseRuleReply =>
    o.ok
      ? { ok: true, rule: houseRuleView(o.rule, player) }
      : { ok: false, status: STATUS[o.why], error: o.reason };
  return {
    list: (player) => rules.list(player).map((r) => houseRuleView(r, player)),
    create: (player, body) => reply(player, rules.create(player, body)),
    revise: (player, id, body) => reply(player, rules.revise(player, id, body)),
    setVisibility: (player, id, body) => reply(player, rules.setVisibility(player, id, body)),
  };
}
