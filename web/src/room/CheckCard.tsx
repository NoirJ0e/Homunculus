import type { Offer } from "./types.ts";

/** ADR-0022 #140 — the roll is made and its result waits on the roller: a
 *  村规 lets them change it (「用掉它：失败 → 成功」) or leave it (「不用」).
 *  Only once they choose does the DM hear it. The words are the rule's. */
export function OfferCard({
  offer,
  onChoose,
}: {
  offer: Offer;
  onChoose: (take: boolean) => void;
}) {
  return (
    <section
      aria-label="检定"
      className="mb-2 grid grid-cols-2 gap-2 rounded border border-accent/40 bg-accent/10 px-4 py-3 md:flex md:items-center md:gap-3"
    >
      <span className="col-span-2 md:flex-1">
        村规「<strong className="text-accent-text">{offer.rule}</strong>」：结果先停在你这里
      </span>
      <button
        onClick={() => onChoose(true)}
        className="rounded bg-accent px-4 py-2 font-medium text-on-accent hover:bg-accent-hover"
      >
        {offer.take}
      </button>
      <button
        onClick={() => onChoose(false)}
        className="rounded border border-accent/60 px-3 py-2 hover:bg-accent/20"
      >
        {offer.decline}
      </button>
    </section>
  );
}
