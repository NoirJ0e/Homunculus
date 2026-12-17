import type { RuleSystemModule } from "../types.js";
import { dnd5eChecks } from "./checks.js";
import { dnd5eSheet } from "./sheet.js";

/** Dungeons & Dragons 5th edition (ADR-0019). No books yet (#134): the prep
 *  agents can't write one, so a D&D campaign can't be opened. */
export const dnd5e: RuleSystemModule = {
  id: "dnd5e",
  label: "龙与地下城第 5 版",
  shortLabel: "D&D5e",
  bcdiceId: "DungeonsAndDragons5",
  pitch: "龙与地下城第 5 版：奇幻冒险，种族、职业、等级成长与战斗；角色是冒险者。",
  sheet: dnd5eSheet,
  checks: dnd5eChecks,
  vocabulary: {
    character: "冒险者",
    pursuit: "冒险",
    host: "DM",
    module: "冒险模组",
    genre: "剑与魔法",
  },
  capabilities: { vault: false, seat: false },
};
