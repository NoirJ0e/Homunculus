/**
 * ADR-0022 #148 — the 村规 ticked by default when opening a campaign with a
 * book: the ones it recommends that are on offer (the player can see them and
 * they apply to the book's system). Anything else it recommends stays off —
 * the server would refuse it. The player can untick any of them.
 *
 * No imports: plain data in, so a test can call it as is.
 */
export function recommendedChoice(
  recommended: readonly { readonly id: string }[],
  offered: readonly { readonly id: string }[],
): ReadonlySet<string> {
  const on = new Set(offered.map((r) => r.id));
  return new Set(recommended.map((r) => r.id).filter((id) => on.has(id)));
}
