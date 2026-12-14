import { useEffect, useState } from "react";
import type { VaultCardView } from "../../../src/adapters/web/protocol.ts";
import type { RunCommand } from "./types.ts";

const SYSTEMS = [
  { id: "coc7", label: "克苏鲁的呼唤 7 版", ready: true },
  { id: "dnd5e", label: "龙与地下城 5E（即将支持）", ready: false },
] as const;

/** 「开一张卡」: pick a rule system, then a vault card room opens (ADR-0016).
 *  `contents`: the button and the system row sit in the caller's grid — the
 *  row drops to its own full-width line under the buttons. */
export function NewCard({ run }: { run: RunCommand }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="contents">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full rounded bg-accent px-4 py-2 font-medium text-on-accent hover:bg-accent-hover"
      >
        开一张卡
      </button>
      {open && (
        <div
          role="group"
          aria-label="选规则系统"
          className="order-last col-span-full flex flex-wrap gap-2 text-sm"
        >
          {SYSTEMS.map((s) => (
            <button
              key={s.id}
              disabled={!s.ready}
              onClick={() => void run("new-card", { system: s.id })}
              className="rounded border border-line px-3 py-1 hover:bg-hover disabled:opacity-40"
            >
              {s.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 「我的卡」: the player's vault, each card folding open to the whole sheet.
 *  Re-fetched on every (re)connect, like the campaign list. */
export function MyCards({ online }: { online: boolean }) {
  const [cards, setCards] = useState<readonly VaultCardView[]>();
  useEffect(() => {
    if (!online) return;
    let live = true;
    void fetch("/api/cards")
      .then((r) => (r.ok ? (r.json() as Promise<VaultCardView[]>) : Promise.reject(r)))
      .then(
        (c) => live && setCards(c),
        () => {},
      );
    return () => {
      live = false;
    };
  }, [online]);
  if (cards === undefined) return null;
  return (
    <section aria-label="我的卡" className="text-sm">
      <h2 className="mb-1 font-medium text-muted">我的卡</h2>
      {cards.length === 0 ? (
        <p className="text-subtle">卡库还是空的。</p>
      ) : (
        <ul className="space-y-1">
          {cards.map((c) => (
            <li key={c.id}>
              <details className="rounded border border-line-subtle px-3 py-2">
                <summary className="flex cursor-pointer flex-wrap items-center gap-2">
                  <strong className="text-human">{c.persona.name}</strong>
                  {c.sheet.occupation && <span className="text-muted">{c.sheet.occupation}</span>}
                  <span className="text-subtle">{c.system.toUpperCase()}</span>
                </summary>
                <div className="mt-1 space-y-1 text-muted">
                  {c.persona.background && <p>{c.persona.background}</p>}
                  <p>性格：{c.persona.temperament}</p>
                  {c.persona.goals.length > 0 && <p>目标：{c.persona.goals.join("；")}</p>}
                  {c.persona.voice && <p>说话：{c.persona.voice}</p>}
                  <p className="text-subtle">
                    {Object.entries(c.sheet.attributes ?? {})
                      .map(([k, v]) => `${k} ${v}`)
                      .join(" · ")}
                    {c.sheet.luck !== undefined && ` · 幸运 ${c.sheet.luck}`}
                    {c.sheet.sanity !== undefined && ` · 理智 ${c.sheet.sanity}`}
                  </p>
                  <p className="text-subtle">
                    {Object.entries(c.sheet.skills ?? {})
                      .map(([k, v]) => `${k} ${v}`)
                      .join(" · ")}
                  </p>
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
