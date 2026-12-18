import { useEffect, useRef, useState } from "react";
import type { ShownDie, ThrownDice } from "../../../src/adapters/web/protocol.ts";

/** How long a die tumbles before it lands (the CSS `die-tumble` keyframes). */
export const TUMBLE_MS = 900;
/** Each die starts a little after the one before it. */
const STAGGER_MS = 90;

/** Each die's outline (viewBox 0 0 100 100), flat like a search page's roller:
 *  d4 a triangle, d6 a square, d8 a diamond, d10 a kite, d12 a pentagon, d20
 *  a hexagon with its face drawn in. Anything else is a disc. */
function Outline({ sides }: { sides: number }) {
  const body = "fill-accent stroke-accent-text";
  switch (sides) {
    case 4:
      return <polygon points="50,6 95,88 5,88" className={body} />;
    case 6:
      return <rect x="10" y="10" width="80" height="80" rx="12" className={body} />;
    case 8:
      return <polygon points="50,4 94,50 50,96 6,50" className={body} />;
    case 10:
    case 100:
      return <polygon points="50,4 94,42 50,96 6,42" className={body} />;
    case 12:
      return <polygon points="50,4 96,38 78,94 22,94 4,38" className={body} />;
    case 20:
      return (
        <>
          <polygon points="50,3 94,27 94,73 50,97 6,73 6,27" className={body} />
          <polygon
            points="50,20 80,70 20,70"
            className="fill-none stroke-on-accent"
            strokeOpacity={0.35}
            strokeWidth={2}
          />
        </>
      );
    default:
      return <circle cx="50" cy="50" r="45" className={body} />;
  }
}

/** A face the die could show, for the flicker while it tumbles. */
function anyFace(die: ShownDie): string {
  const n = (k: number) => Math.floor(Math.random() * k);
  // A CoC tens die reads 00–90, its units die 0–9 (#149: the engine's words).
  if (die.sides === 10 && /^\d0$/.test(die.face)) return `${n(10)}0`;
  if (die.sides === 10 && die.face.length === 1) return String(n(10));
  return String(n(die.sides) + 1);
}

const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function Die({ die, tumble, delay }: { die: ShownDie; tumble: boolean; delay: number }) {
  const [face, setFace] = useState(() => (tumble ? anyFace(die) : die.face));
  useEffect(() => {
    if (!tumble) return;
    const flicker = setInterval(() => setFace(anyFace(die)), 70);
    const land = setTimeout(() => {
      clearInterval(flicker);
      setFace(die.face);
    }, delay + TUMBLE_MS);
    return () => {
      clearInterval(flicker);
      clearTimeout(land);
    };
  }, [die, tumble, delay]);
  const small = face.length > 2;
  return (
    <svg
      viewBox="0 0 100 100"
      role="img"
      aria-label={`d${die.sides}：${die.face}${die.dropped ? "（不取）" : ""}`}
      className={`size-11 shrink-0 ${tumble ? "animate-die-tumble" : ""} ${
        die.dropped ? "opacity-35 grayscale" : ""
      }`}
      style={tumble ? { animationDelay: `${delay}ms` } : undefined}
    >
      <Outline sides={die.sides} />
      <text
        x="50"
        y={die.sides === 4 ? 66 : 52}
        textAnchor="middle"
        dominantBaseline="central"
        className="fill-on-accent font-bold"
        fontSize={small ? 26 : die.sides === 4 ? 30 : 36}
      >
        {face}
      </text>
    </svg>
  );
}

/**
 * A roll's dice (#149). The engine decided every face; a fresh roll tumbles
 * them for a moment and lands on those faces, then calls `onSettled` (the
 * line under it waits for that). A replayed one just shows them.
 */
export function DiceTumble({
  dice,
  fresh,
  onSettled,
}: {
  dice: ThrownDice;
  fresh: boolean;
  onSettled?: () => void;
}) {
  // Decided once, on mount: later renders don't re-roll.
  const [tumble] = useState(() => fresh && !reducedMotion());
  const settled = useRef(onSettled);
  settled.current = onSettled;
  const count = dice.reduce((n, t) => n + t.length, 0);
  useEffect(() => {
    if (!tumble) return settled.current?.();
    const t = setTimeout(() => settled.current?.(), TUMBLE_MS + STAGGER_MS * (count - 1) + 100);
    return () => clearTimeout(t);
  }, [tumble, count]);
  let i = 0;
  return (
    <div aria-label="骰子" className="my-1 flex flex-wrap items-center gap-x-3 gap-y-1">
      {dice.map((throwOf, t) => (
        <div key={t} className="flex items-center gap-1">
          {throwOf.map((die, d) => (
            <Die key={d} die={die} tumble={tumble} delay={STAGGER_MS * i++} />
          ))}
        </div>
      ))}
    </div>
  );
}
