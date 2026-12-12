import { useState } from "react";

/** A free roll not tied to any check (BCDice expression, e.g. 2d6 / 1d20+3). */
export function FreeRoll({ onRoll }: { onRoll: (expr: string) => void }) {
  const [expr, setExpr] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (expr.trim()) onRoll(expr.trim());
        setExpr("");
      }}
      className="flex gap-1"
    >
      <input
        aria-label="掷骰表达式"
        value={expr}
        onChange={(e) => setExpr(e.target.value)}
        maxLength={100}
        placeholder="2d6"
        className="w-20 rounded bg-sunken px-2 py-1 text-sm outline-none focus:ring-1 focus:ring-ring"
      />
      <button className="rounded border border-line px-2 py-1 text-sm hover:bg-hover">掷</button>
    </form>
  );
}
