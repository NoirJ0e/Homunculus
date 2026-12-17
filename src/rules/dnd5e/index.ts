import type { RuleSystemModule } from "../types.js";

/** Dungeons & Dragons 5th edition (ADR-0019). */
export const dnd5e: RuleSystemModule = {
  id: "dnd5e",
  label: "龙与地下城第 5 版",
  shortLabel: "D&D5e",
  bcdiceId: "DungeonsAndDragons5",
  pitch: "龙与地下城第 5 版：奇幻冒险，种族、职业、等级成长与战斗；角色是冒险者。",
  genesisFields: [
    {
      key: "levelBand",
      ask: "等级区间：一对整数 [最低, 最高]（如 [1, 5]），控制角色强度。",
      required: true,
    },
  ],
  capabilities: { prep: false, vault: false, seat: false, stagedChargen: false },
};
