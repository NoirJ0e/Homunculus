import type { Check } from "./types.ts";

/** The pending check: the player pulls the trigger themselves (ADR-0013). */
export function CheckCard({
  check,
  onRoll,
}: {
  check: Check;
  onRoll: (advantage?: "advantage" | "disadvantage") => void;
}) {
  return (
    <section
      aria-label="检定"
      className="mb-2 grid grid-cols-3 gap-2 rounded border border-accent/40 bg-accent/10 px-4 py-3 md:flex md:items-center md:gap-3"
    >
      <span className="col-span-3 md:flex-1">
        {check.mode === "attack" ? "攻击" : "检定"}：
        <strong className="text-accent-text">{check.skill}</strong>
      </span>
      <button
        onClick={() => onRoll()}
        className="rounded bg-accent px-4 py-2 font-medium text-on-accent hover:bg-accent-hover"
      >
        掷骰
      </button>
      <button
        onClick={() => onRoll("advantage")}
        className="rounded border border-accent/60 px-3 py-2 hover:bg-accent/20"
      >
        优势
      </button>
      <button
        onClick={() => onRoll("disadvantage")}
        className="rounded border border-accent/60 px-3 py-2 hover:bg-accent/20"
      >
        劣势
      </button>
    </section>
  );
}
