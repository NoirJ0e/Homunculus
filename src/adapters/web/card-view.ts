import type { VaultCard } from "../../ports/card-vault.js";
import { ruleSystem } from "../../rules/index.js";
import type { VaultCardView } from "./protocol.js";

/** A vault card as the page gets it (GET /api/cards): the sheet already
 *  rendered by its own system (#131), so the page knows no system's fields. */
export function vaultCardView(c: VaultCard): VaultCardView {
  const sheet = ruleSystem(c.sheet.system).sheet;
  const headline = sheet.headline(c.sheet);
  return {
    id: c.id,
    system: c.system,
    createdAt: c.createdAt,
    ...(c.origin !== undefined && { origin: c.origin }),
    persona: c.soul.personaCore,
    ...(headline !== undefined && { headline }),
    summary: sheet.summary(c.sheet),
  };
}
