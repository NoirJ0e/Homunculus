import { useEffect, useState } from "react";
import type { SystemView, VaultCardView } from "../../../src/adapters/web/protocol.ts";
import type { RunCommand } from "./types.ts";

/** The rule systems, from the server (ADR-0019) — the page doesn't hardcode them. */
function useSystems(): readonly SystemView[] {
  const [systems, setSystems] = useState<readonly SystemView[]>([]);
  useEffect(() => {
    void fetch("/api/systems")
      .then((r) => (r.ok ? (r.json() as Promise<SystemView[]>) : []))
      .then(setSystems, () => {});
  }, []);
  return systems;
}

/** 「开一张卡」: pick a rule system, then a vault card room opens (ADR-0016).
 *  `contents`: the button and the system row sit in the caller's grid — the
 *  row drops to its own full-width line under the buttons. */
export function NewCard({ run }: { run: RunCommand }) {
  const [open, setOpen] = useState(false);
  const systems = useSystems();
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
          {systems.map((s) => (
            <button
              key={s.id}
              disabled={!s.vault}
              onClick={() => void run("new-card", { system: s.id })}
              className="rounded border border-line px-3 py-1 hover:bg-hover disabled:opacity-40"
            >
              {s.label}
              {!s.vault && "（即将支持）"}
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

/** 「带卡入座」(#88): pick a vault card of this campaign's rule system; the
 *  server copies it into a card room for this campaign's review. */
export function SeatCard({ system, run }: { system: string | undefined; run: RunCommand }) {
  const [cards, setCards] = useState<readonly VaultCardView[]>();
  const open = cards !== undefined;
  const toggle = () => {
    if (open) return setCards(undefined);
    void fetch("/api/cards")
      .then((r) => (r.ok ? (r.json() as Promise<VaultCardView[]>) : Promise.reject(r)))
      .then(setCards, () => setCards([]));
  };
  const fitting = cards?.filter((c) => c.system === system) ?? [];
  return (
    <div className="relative">
      <button
        onClick={toggle}
        aria-expanded={open}
        className="rounded border border-line px-2 py-1 text-sm hover:bg-hover"
      >
        带卡入座
      </button>
      {open && (
        <div
          role="group"
          aria-label="卡库里的卡"
          className="mt-2 space-y-1 text-sm md:absolute md:right-0 md:z-10 md:w-64 md:rounded md:border md:border-line md:bg-raised md:p-2"
        >
          {fitting.length === 0 ? (
            <p className="text-subtle">
              卡库里没有这个团能用的卡（{system?.toUpperCase()}）。
              <a href="/" className="text-accent-text underline">
                回首页开一张
              </a>
            </p>
          ) : (
            fitting.map((c) => (
              <button
                key={c.id}
                onClick={() => void run("seat-card", { card: c.id })}
                className="flex w-full items-center gap-2 rounded border border-line px-2 py-1 text-left hover:bg-hover"
              >
                <strong className="text-human">{c.persona.name}</strong>
                {c.sheet.occupation && <span className="text-muted">{c.sheet.occupation}</span>}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
