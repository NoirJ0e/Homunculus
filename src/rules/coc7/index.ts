import type { RuleSystemModule } from "../types.js";

/** Call of Cthulhu 7th edition (ADR-0019). */
export const coc7: RuleSystemModule = {
  id: "coc7",
  label: "克苏鲁的呼唤第 7 版",
  shortLabel: "CoC7",
  bcdiceId: "Cthulhu7th",
  pitch:
    "克苏鲁的呼唤第 7 版：凡人调查员面对不可名状之物，靠调查与理智而不是战斗；角色是有职业的普通人。",
  genesisFields: [
    {
      key: "era",
      ask: "年代/背景（如「1920 年代波士顿」「现代上海」）；玩家不在意就不填，按 1920 年代处理。",
      required: false,
    },
  ],
  capabilities: { prep: true, vault: true, seat: true, stagedChargen: true },
};
