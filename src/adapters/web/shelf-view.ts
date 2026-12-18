import type { LibraryEntry } from "../../ports/scenario-store.js";
import type { HouseRules } from "../../runtime/house-rules.js";
import { ruleSystem } from "../../rules/index.js";
import type { ShelfBookView } from "./protocol.js";

/**
 * A book as `player`'s shelf shows it (ADR-0020 #136): what to pick it by,
 * without spoilers — and, ADR-0022 #148, the 村规 it recommends that this
 * player could enable (the rest are not named).
 */
export function shelfBookView(
  b: LibraryEntry,
  player: string,
  rules?: Pick<HouseRules, "recommended">,
): ShelfBookView {
  return {
    id: b.id,
    title: b.title,
    premise: b.premise,
    system: b.system,
    systemLabel: ruleSystem(b.system).shortLabel,
    version: b.version,
    updatedAt: b.updatedAt,
    visibility: b.visibility,
    mine: b.ownerId === player,
    houseRules: (rules?.recommended(player, b.system, b.houseRules ?? []) ?? []).map((r) => ({
      id: r.id,
      label: r.label,
    })),
  };
}
