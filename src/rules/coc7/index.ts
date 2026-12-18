import type { RuleSystemModule } from "../types.js";
import { Coc7Chargen } from "./chargen.js";
import { COC7_ONBOARDING, coc7ChargenPrompt } from "./chargen-prompt.js";
import { coc7Checks } from "./checks.js";
import { coc7Books, coc7Vocabulary } from "./books.js";
import { coc7Sheet } from "./sheet.js";
import { coc7Vitals } from "./vitals.js";

/** Call of Cthulhu 7th edition (ADR-0019). */
export const coc7: RuleSystemModule = {
  id: "coc7",
  label: "克苏鲁的呼唤第 7 版",
  shortLabel: "CoC7",
  bcdiceId: "Cthulhu7th",
  pitch:
    "克苏鲁的呼唤第 7 版：凡人调查员面对不可名状之物，靠调查与理智而不是战斗；角色是有职业的普通人。",
  sheet: coc7Sheet,
  chargen: {
    create: (rng, mode) => new Coc7Chargen(rng, mode),
    restore: (rng, card) =>
      card.sheet.system === "coc7"
        ? Coc7Chargen.restore(rng, { persona: card.persona, sheet: card.sheet })
        : undefined,
    prompt: coc7ChargenPrompt,
    onboarding: COC7_ONBOARDING,
  },
  checks: coc7Checks,
  vocabulary: coc7Vocabulary,
  books: coc7Books,
  vitals: coc7Vitals,
  capabilities: { vault: true, seat: true },
};
