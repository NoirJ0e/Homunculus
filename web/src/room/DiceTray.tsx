import { useEffect, useState } from "react";

const SIDES = [4, 6, 8, 10, 12, 20, 100] as const;

/** The dice picked so far, as a BCDice sum: `2D6+1D20+3`. */
export function trayExpr(pool: Readonly<Record<number, number>>, modifier: number): string {
  const dice = SIDES.filter((s) => (pool[s] ?? 0) > 0).map((s) => `${pool[s]}D${s}`);
  if (dice.length === 0) return "";
  return dice.join("+") + (modifier > 0 ? `+${modifier}` : modifier < 0 ? `${modifier}` : "");
}

/**
 * A free roll not tied to any check (#149): pick dice like a search page's
 * roller — d4 … d100, as many of each as you like — add a modifier, and roll.
 * The server rolls them (BCDice); the record shows them tumbling. A raw BCDice
 * expression (2d6 / 1d20+3) still works below.
 */
export function DiceTray({ onRoll }: { onRoll: (expr: string) => void }) {
  const [pool, setPool] = useState<Record<number, number>>({});
  const [modifier, setModifier] = useState(0);
  const [expr, setExpr] = useState("");
  const picked = trayExpr(pool, modifier);
  const clear = () => {
    setPool({});
    setModifier(0);
  };
  return (
    <details className="group relative">
      <summary className="cursor-pointer list-none rounded border border-line px-2 py-1 text-sm hover:bg-hover">
        骰盘
      </summary>
      <div
        aria-label="骰盘"
        role="group"
        className="mt-1 w-full space-y-2 rounded border border-line bg-raised p-3 text-sm md:absolute md:right-0 md:z-10 md:w-72 md:shadow-lg"
      >
        <div className="grid grid-cols-4 gap-1">
          {SIDES.map((s) => (
            <button
              key={s}
              // The count badge is shown, not read: 「将要掷」 says it in full.
              aria-label={`d${s}`}
              onClick={() => setPool((p) => ({ ...p, [s]: Math.min((p[s] ?? 0) + 1, 20) }))}
              className="relative rounded border border-line px-1 py-1 hover:bg-hover"
            >
              d{s}
              {(pool[s] ?? 0) > 0 && (
                <span className="absolute -top-1.5 -right-1.5 rounded-full bg-accent px-1.5 text-xs text-on-accent">
                  {pool[s]}
                </span>
              )}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2">
          <span className="text-muted">修正值</span>
          <button
            aria-label="修正值减一"
            onClick={() => setModifier((m) => m - 1)}
            className="rounded border border-line px-2 hover:bg-hover"
          >
            −
          </button>
          <input
            aria-label="修正值"
            inputMode="numeric"
            value={modifier}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isInteger(n)) setModifier(Math.max(-99, Math.min(99, n)));
            }}
            className="w-12 rounded bg-sunken px-1 py-0.5 text-center outline-none focus:ring-1 focus:ring-ring"
          />
          <button
            aria-label="修正值加一"
            onClick={() => setModifier((m) => m + 1)}
            className="rounded border border-line px-2 hover:bg-hover"
          >
            +
          </button>
        </label>
        <div className="flex items-center gap-2">
          <span aria-label="将要掷" className="flex-1 truncate font-mono text-muted">
            {picked || "点上面的骰子"}
          </span>
          <button onClick={clear} className="rounded border border-line px-2 py-1 hover:bg-hover">
            清空
          </button>
          <button
            disabled={!picked}
            onClick={() => {
              onRoll(picked);
              clear();
            }}
            className="rounded bg-accent px-3 py-1 font-medium text-on-accent hover:bg-accent-hover disabled:opacity-40"
          >
            掷骰盘
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (expr.trim()) onRoll(expr.trim());
            setExpr("");
          }}
          className="flex gap-1 border-t border-line-subtle pt-2"
        >
          <input
            aria-label="掷骰表达式"
            value={expr}
            onChange={(e) => setExpr(e.target.value)}
            maxLength={100}
            placeholder="或直接写：2d6+1"
            className="min-w-0 flex-1 rounded bg-sunken px-2 py-1 outline-none focus:ring-1 focus:ring-ring"
          />
          <button className="rounded border border-line px-2 py-1 hover:bg-hover">掷</button>
        </form>
      </div>
    </details>
  );
}

/**
 * #149 — 自动投掷: on, my checks are rolled as soon as the DM calls them (no
 * extra dice); off, I roll each one myself. Mine, kept on the server, so it
 * holds on every device and while the page is away.
 */
export function AutoRollToggle() {
  const [on, setOn] = useState<boolean>();
  useEffect(() => {
    void fetch("/api/me")
      .then((r) => (r.ok ? (r.json() as Promise<{ autoRoll?: boolean }>) : undefined))
      .then((me) => setOn(typeof me?.autoRoll === "boolean" ? me.autoRoll : undefined))
      .catch(() => setOn(undefined));
  }, []);
  if (on === undefined) return null;
  return (
    <label className="flex items-center gap-1 rounded border border-line px-2 py-1 text-sm hover:bg-hover">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => {
          const next = e.target.checked;
          setOn(next);
          void fetch("/api/me/prefs", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ autoRoll: next }),
          }).then(
            (r) => !r.ok && setOn(!next),
            () => setOn(!next),
          );
        }}
      />
      自动投掷
    </label>
  );
}
