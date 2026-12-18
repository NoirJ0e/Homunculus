import { useEffect, useState } from "react";
import { type DiceNeed, diceSumText, sameNeed } from "../../../src/domain/dice-sum.ts";
import type { Check } from "./types.ts";

const SIDES = [4, 6, 8, 10, 12, 20, 100] as const;

/** Dice picked on a tray: how many of each, by sides. */
type Pool = Readonly<Record<number, number>>;

const needOf = (pool: Pool, add: number): DiceNeed => ({
  dice: Object.entries(pool)
    .filter(([, n]) => n > 0)
    .map(([sides, count]) => ({ sides: Number(sides), count })),
  add,
});
const poolOf = (need: DiceNeed): Pool =>
  Object.fromEntries(need.dice.map((d) => [d.sides, d.count]));

/** The dice picked so far, as a BCDice sum: `2D6+1D20+3` ("" = none). */
export function trayExpr(pool: Pool, add: number): string {
  const need = needOf(pool, add);
  return need.dice.length === 0 ? "" : diceSumText(need);
}

/**
 * The dice and the modifier, picked by hand (#149): a button per die — d4 …
 * d100, plus any other a roll asks for (a d3) — its badge the count (tap the
 * badge to take one back), and the modifier added to the total.
 */
function DicePicker({
  pool,
  setPool,
  add,
  setAdd,
  extra = [],
}: {
  pool: Pool;
  setPool: (f: (p: Pool) => Pool) => void;
  add: number;
  setAdd: (f: (a: number) => number) => void;
  extra?: readonly number[];
}) {
  const sides = [...new Set([...SIDES, ...extra])].sort((a, b) => a - b);
  const bump = (s: number, by: number) =>
    setPool((p) => ({ ...p, [s]: Math.max(0, Math.min((p[s] ?? 0) + by, 20)) }));
  return (
    <>
      <div className="grid grid-cols-4 gap-1 md:grid-cols-8">
        {sides.map((s) => (
          <div key={s} className="relative">
            <button
              // The count badge is shown, not read: 「将要掷」 says it in full.
              aria-label={`d${s}`}
              onClick={() => bump(s, 1)}
              className="w-full rounded border border-line px-1 py-1 hover:bg-hover"
            >
              d{s}
            </button>
            {(pool[s] ?? 0) > 0 && (
              <button
                aria-label={`少一颗 d${s}`}
                onClick={() => bump(s, -1)}
                // A badge, not a full-size button: the touch minimum (index.css)
                // is unlayered, so only an inline style undoes it.
                style={{ minHeight: 0 }}
                className="absolute -top-2 -right-2 rounded-full bg-accent px-2 text-xs leading-5 text-on-accent"
              >
                {pool[s]}
              </button>
            )}
          </div>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <span className="text-muted">修正值</span>
        <button
          aria-label="修正值减一"
          onClick={() => setAdd((m) => m - 1)}
          className="rounded border border-line px-2 hover:bg-hover"
        >
          −
        </button>
        <input
          aria-label="修正值"
          inputMode="numeric"
          value={add}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isInteger(n)) setAdd(() => Math.max(-99, Math.min(99, n)));
          }}
          className="w-12 rounded bg-sunken px-1 py-0.5 text-center outline-none focus:ring-1 focus:ring-ring"
        />
        <button
          aria-label="修正值加一"
          onClick={() => setAdd((m) => m + 1)}
          className="rounded border border-line px-2 hover:bg-hover"
        >
          +
        </button>
        <span aria-label="将要掷" className="ml-auto truncate font-mono text-muted">
          {trayExpr(pool, add) || "点上面的骰子"}
        </span>
      </div>
    </>
  );
}

/**
 * A free roll not tied to any check (#149): pick dice like a search page's
 * roller, add a modifier, and roll. The server rolls them (BCDice); the record
 * shows them tumbling. A raw BCDice expression (2d6 / 1d20+3) still works below.
 */
export function DiceTray({ onRoll }: { onRoll: (expr: string) => void }) {
  const [pool, setPool] = useState<Pool>({});
  const [add, setAdd] = useState(0);
  const [expr, setExpr] = useState("");
  const picked = trayExpr(pool, add);
  const clear = () => {
    setPool({});
    setAdd(0);
  };
  return (
    <details className="group relative">
      <summary className="cursor-pointer list-none rounded border border-line px-2 py-1 text-sm hover:bg-hover">
        骰盘
      </summary>
      <div
        aria-label="骰盘"
        role="group"
        className="mt-1 w-full space-y-2 rounded border border-line bg-raised p-3 text-sm md:absolute md:right-0 md:z-10 md:w-96 md:shadow-lg"
      >
        <DicePicker pool={pool} setPool={setPool} add={add} setAdd={setAdd} />
        <div className="flex justify-end gap-2">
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

const AUTO_PICK = "homunculus.autoPick";
/** #150 — 「自动选好骰子」, this browser's: on unless turned off. */
function useAutoPick(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(AUTO_PICK) !== "off";
    } catch {
      return true;
    }
  });
  return [
    on,
    (next) => {
      setOn(next);
      try {
        localStorage.setItem(AUTO_PICK, next ? "on" : "off");
      } catch {
        // Storage unavailable: it holds for this page only.
      }
    },
  ];
}

/**
 * The roll the table waits on (#150), as a dice tray in the check card's
 * place: a check — its kind, skill, what it needs, the system's extra dice to
 * declare (CoC 奖励骰/惩罚骰, toggled) — or plain dice the DM asked for
 * (理智损失 1D4). The dice it takes are said by the server; with 「自动选好骰子」
 * on they're already picked, so one press rolls. Picked wrong, the roll
 * button greys out and says what this roll takes. The server rolls either way.
 */
export function CheckTray({
  check,
  onRoll,
}: {
  check: Check;
  onRoll: (modifier?: string) => void;
}) {
  const [autoPick, setAutoPick] = useAutoPick();
  const [declared, setDeclared] = useState<string>();
  const need = check.modifiers.find((m) => m.id === declared)?.need ?? check.need;
  const [pool, setPool] = useState<Pool>(() => (autoPick ? poolOf(need) : {}));
  const [add, setAdd] = useState(() => (autoPick ? need.add : 0));
  const wanted = diceSumText(need);
  // A new need (another declaration, picking turned on): pick it afresh.
  useEffect(() => {
    if (!autoPick) return;
    setPool(poolOf(need));
    setAdd(need.add);
    // `wanted` is the need, written out: it changes when the need does.
  }, [wanted, autoPick]);
  const right = sameNeed(needOf(pool, add), need);
  return (
    <section
      aria-label="检定"
      className="mb-2 space-y-2 rounded border border-accent/40 bg-accent/10 px-4 py-3 text-sm"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="flex-1 text-base">
          {check.label}：<strong className="text-accent-text">{check.skill}</strong>
          {check.requirement && `（${check.requirement}）`}
          <span className="ml-2 font-mono text-muted">{wanted}</span>
        </span>
        <label className="flex items-center gap-1 text-muted">
          <input
            type="checkbox"
            checked={autoPick}
            onChange={(e) => setAutoPick(e.target.checked)}
          />
          自动选好骰子
        </label>
      </div>
      <DicePicker
        pool={pool}
        setPool={setPool}
        add={add}
        setAdd={setAdd}
        extra={need.dice.map((d) => d.sides)}
      />
      <div className="flex flex-wrap items-center gap-2">
        {check.modifiers.map((m) => (
          <button
            key={m.id}
            aria-pressed={declared === m.id}
            onClick={() => setDeclared((d) => (d === m.id ? undefined : m.id))}
            className="rounded border border-accent/60 px-3 py-1.5 hover:bg-accent/20 aria-pressed:bg-accent/30 aria-pressed:font-medium"
          >
            {m.label}
          </button>
        ))}
        {!right && (
          <span role="status" className="text-danger">
            选错骰子了：这次要掷 {wanted}
          </span>
        )}
        <button
          disabled={!right}
          onClick={() => onRoll(declared)}
          className="ml-auto rounded bg-accent px-5 py-1.5 font-medium text-on-accent hover:bg-accent-hover disabled:opacity-40"
        >
          掷骰
        </button>
      </div>
    </section>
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
