import type { Check } from "./types.ts";

/** The pending check: the player pulls the trigger themselves (ADR-0013). The
 *  kind of roll and the extra-dice buttons are the campaign's system's (#133:
 *  CoC 奖励骰/惩罚骰, D&D 优势/劣势) — the page knows none of them; nor what
 *  the roll needs (#145: 「需要连续 3 次大成功」), which comes as words. */
export function CheckCard({
  check,
  onRoll,
}: {
  check: Check;
  onRoll: (modifier?: string) => void;
}) {
  return (
    <section
      aria-label="检定"
      className="mb-2 grid grid-cols-3 gap-2 rounded border border-accent/40 bg-accent/10 px-4 py-3 md:flex md:items-center md:gap-3"
    >
      <span className="col-span-3 md:flex-1">
        {check.label}：<strong className="text-accent-text">{check.skill}</strong>
        {check.requirement && `（${check.requirement}）`}
      </span>
      <button
        onClick={() => onRoll()}
        className="rounded bg-accent px-4 py-2 font-medium text-on-accent hover:bg-accent-hover"
      >
        掷骰
      </button>
      {check.modifiers.map((m) => (
        <button
          key={m.id}
          onClick={() => onRoll(m.id)}
          className="rounded border border-accent/60 px-3 py-2 hover:bg-accent/20"
        >
          {m.label}
        </button>
      ))}
    </section>
  );
}
