import type { ZodRawShape } from "zod";
import type { CampaignHouseRule, RuleSystem } from "../domain/campaign.js";
import type { ActorId, CampaignId } from "../domain/ids.js";
import type { CharacterSheet } from "../domain/sheet.js";
import type { RollChoice } from "../engine/referee.js";
import type { RollRequest, RollResult } from "../ports/dice.js";
import type { Holdings, ResourceStore } from "../ports/resource-store.js";
import { mechanicalRulesOf, type MechanicalHouseRule } from "../rules/house/index.js";
import { ruleSystem } from "../rules/index.js";

/**
 * house-mechanics.ts — a table's 机制村规 at work (ADR-0022 #140): the enabled
 * rules' hooks bound to one campaign — their DM tools, the choice offered
 * after a roll (the referee's `afterRoll`), and what each character holds,
 * kept in the campaign's resource doc (it lasts the campaign, survives a
 * restart, never touches the card).
 */

/** A rule's DM tool, bound to this table: `run` gets its validated args. */
export interface BoundHouseTool {
  readonly name: string;
  readonly description: string;
  readonly params: ZodRawShape;
  run(args: Readonly<Record<string, unknown>>): { readonly ok: boolean; readonly text: string };
}

export interface HouseMechanics {
  /** The DM tools the enabled rules add. */
  readonly tools: readonly BoundHouseTool[];
  /** After a roll: the choice its roller gets (the first rule that offers one). */
  afterRoll(actor: ActorId, check: RollRequest, result: RollResult): RollChoice | undefined;
  /** What a character holds. */
  held(actor: string): Holdings;
}

export interface HouseMechanicsDeps {
  readonly campaign: CampaignId;
  readonly system: RuleSystem;
  /** The campaign's enabled 村规 (its 机制村规 are picked out). */
  readonly houseRules: readonly CampaignHouseRule[] | undefined;
  readonly resources: ResourceStore;
  /** The roller's sheet (an offer reads their skill). */
  readonly sheetOf: (actor: ActorId) => CharacterSheet | undefined;
  /** Who is at the table, by name (a tool's target must be). */
  readonly nameOf: (actor: string) => string | undefined;
}

/** The table's 机制村规 bound to it; undefined when none is enabled. */
export function createHouseMechanics(deps: HouseMechanicsDeps): HouseMechanics | undefined {
  const rules = mechanicalRulesOf(deps.houseRules);
  if (rules.length === 0) return undefined;
  const { campaign, resources } = deps;
  const checks = ruleSystem(deps.system).checks;
  const held = (actor: string): Holdings => resources.get(campaign)?.[actor] ?? {};
  /** Change one count by `delta`, within 0..`max`. */
  const add = (actor: string, resource: string, delta: number, max: number): number => {
    const all = resources.get(campaign) ?? {};
    const mine = all[actor] ?? {};
    const next = Math.max(0, Math.min(max, (mine[resource] ?? 0) + delta));
    resources.set(campaign, { ...all, [actor]: { ...mine, [resource]: next } });
    return next;
  };
  const maxOf = (rule: MechanicalHouseRule, resource: string) =>
    rule.resources?.find((r) => r.id === resource)?.max;

  const tools = rules.flatMap((rule) =>
    (rule.tools ?? []).map((t): BoundHouseTool => ({
      name: t.name,
      description: t.description,
      params: t.params,
      run: (args) =>
        t.run(args, {
          nameOf: deps.nameOf,
          held,
          // Only the rule's own resources, within their cap.
          add: (actor, resource, delta) => {
            const max = maxOf(rule, resource);
            return max === undefined
              ? (held(actor)[resource] ?? 0)
              : add(actor, resource, delta, max);
          },
        }),
    })),
  );

  return {
    tools,
    held,
    afterRoll(actor, check, result) {
      const sheet = deps.sheetOf(actor);
      if (sheet === undefined || result.tier === undefined) return undefined;
      const { actorId: _, ...spec } = check;
      const outcome = {
        total: result.total,
        success: result.success,
        tier: result.tier,
        detail: result.detail,
      };
      for (const rule of rules) {
        const offer = rule.afterRoll?.({ outcome, check: spec, checks, sheet, held: held(actor) });
        if (offer === undefined) continue;
        return {
          rule: rule.label,
          take: offer.take,
          decline: offer.decline,
          question: offer.question,
          note: offer.note,
          result: { actorId: actor, skill: result.skill, ...offer.outcome },
          commit: () => {
            for (const [resource, n] of Object.entries(offer.spend))
              add(actor, resource, -n, maxOf(rule, resource) ?? Number.MAX_SAFE_INTEGER);
          },
        };
      }
      return undefined;
    },
  };
}

/**
 * What each seat holds under the enabled 机制村规, for the table panel —
 * undefined when no enabled rule keeps anything.
 */
export function resourcesView(
  houseRules: readonly CampaignHouseRule[] | undefined,
  doc: Readonly<Record<string, Holdings>> | undefined,
  seats: readonly { readonly actorId: string; readonly name: string }[],
):
  | { actorId: string; name: string; items: { label: string; count: number; max: number }[] }[]
  | undefined {
  const kept = mechanicalRulesOf(houseRules).flatMap((r) => r.resources ?? []);
  if (kept.length === 0) return undefined;
  return seats.map((s) => ({
    actorId: s.actorId,
    name: s.name,
    items: kept.map((r) => ({ label: r.label, count: doc?.[s.actorId]?.[r.id] ?? 0, max: r.max })),
  }));
}
