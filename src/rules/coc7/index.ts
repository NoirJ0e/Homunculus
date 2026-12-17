import type { RuleSystemModule } from "../types.js";
import { coc7Books, coc7Vocabulary } from "./books.js";
import { coc7Sheet } from "./sheet.js";

/** Call of Cthulhu 7th edition (ADR-0019). */
export const coc7: RuleSystemModule = {
  id: "coc7",
  label: "克苏鲁的呼唤第 7 版",
  shortLabel: "CoC7",
  bcdiceId: "Cthulhu7th",
  pitch:
    "克苏鲁的呼唤第 7 版：凡人调查员面对不可名状之物，靠调查与理智而不是战斗；角色是有职业的普通人。",
  sheet: coc7Sheet,
  vocabulary: coc7Vocabulary,
  books: coc7Books,
  capabilities: { vault: true, seat: true, stagedChargen: true },
};
