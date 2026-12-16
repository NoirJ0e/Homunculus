import { useState } from "react";
import type { CampaignState } from "../../../src/adapters/web/protocol.ts";
import { scenePath, type RunCommand } from "./types.ts";

/**
 * The campaign's table: who is seated and 过审, and the owner's controls — seat
 * yourself, add an AI teammate, sanction an exception, and 开场 (enabled only
 * once every seat passed; the server re-checks — the page is not the gate).
 */
export function TablePanel({
  state,
  campaign,
  scene,
  refresh,
  run,
}: {
  state: CampaignState | undefined;
  campaign: string;
  scene: string;
  refresh: () => void;
  run: RunCommand;
}) {
  const [busy, setBusy] = useState<string>();
  const [wish, setWish] = useState("");
  const [item, setItem] = useState("");

  const act = async (label: string, name: string, options?: Record<string, string>) => {
    setBusy(label);
    await run(name, options);
    setBusy(undefined);
    refresh();
  };

  if (state === undefined) return null;
  const roster = state.roster;
  const ready = roster.length > 0 && roster.every((e) => e.approved);
  const input = "w-32 rounded bg-sunken px-2 py-1 outline-none focus:ring-1 focus:ring-ring";
  const button = "rounded border border-line px-2 py-1 hover:bg-hover disabled:opacity-40";

  return (
    <>
      <nav
        aria-label="场景"
        className="flex flex-wrap gap-2 border-b border-line-subtle py-2 text-sm"
      >
        {state.scenes.map((s) =>
          s === scene ? (
            <span key={s} aria-current="page" className="rounded bg-hover px-2 py-1">
              {s}
            </span>
          ) : (
            <a
              key={s}
              href={scenePath(campaign, s)}
              className="rounded border border-line-subtle px-2 py-1 hover:bg-hover"
            >
              {s}
            </a>
          ),
        )}
        {state.started && !state.paused && (
          <button
            className={`ml-auto ${button}`}
            disabled={!!busy}
            onClick={() => void act("暂停中", "pause")}
          >
            暂停
          </button>
        )}
      </nav>
      <details open={!state.started} className="border-b border-line-subtle py-2 text-sm">
        <summary className="cursor-pointer text-muted">
          战役 · {state.title}
          {state.started && !state.paused && <span className="ml-2 text-success">已开场</span>}
          {state.paused && <span className="ml-2 text-info">已暂停</span>}
          {busy && <span className="ml-2 text-warning">{busy}…</span>}
        </summary>
        {state.prep && (
          // ADR-0017 — the scenario's prep. Title only: the rest is the DM's.
          <p aria-label="团本" className="mt-2">
            {state.prep.state === "prepping" ? (
              <span className="text-warning">
                团本：{state.prep.mode === "full" ? "完整备团" : "备团"}中
                {state.prep.stage && `——${state.prep.stage}`}
                <span className="animate-pulse">…</span>（可以先开卡）
              </span>
            ) : state.prep.state === "adapting" ? (
              <span className="text-warning">
                团本：《{state.prep.title}》按这桌的卡改编中<span className="animate-pulse">…</span>
              </span>
            ) : state.prep.state === "ready" ? (
              <span className="text-success">
                团本：《{state.prep.title}》已就绪
                {state.prep.adaptedFor && !state.prep.unadapted && "（已按这桌改编）"}
              </span>
            ) : (
              <span className="text-danger">团本：备团失败——{state.prep.reason}</span>
            )}
            {/* #119 — a failed prep is not the end: the owner tries again. */}
            {state.prep.state === "failed" && state.isOwner && !state.started && (
              <span className="ml-2 inline-flex gap-2">
                <button
                  className={button}
                  disabled={!!busy}
                  onClick={() => void act("重新备团", "re-prep")}
                >
                  重新备团
                </button>
                {state.prep.retry?.mode === "full" && (
                  <button
                    className={button}
                    disabled={!!busy}
                    onClick={() => void act("重新备团", "re-prep", { mode: "quick" })}
                  >
                    改用快速备团
                  </button>
                )}
              </span>
            )}
            {state.spoiler && state.prep.state === "ready" && (
              <a
                href={`/c/${encodeURIComponent(state.id)}/scenario`}
                className="ml-2 text-accent-text underline"
              >
                查看全本
              </a>
            )}
          </p>
        )}
        <ul aria-label="名单" className="mt-2 flex flex-wrap gap-2">
          {roster.map((e) => (
            <li key={e.actorId} className="rounded border border-line-subtle px-2 py-1">
              {e.name}
              <span className="ml-1 text-subtle">{e.kind === "ai" ? "AI" : "玩家"}</span>
              <span className={`ml-1 ${e.approved ? "text-success" : "text-warning"}`}>
                {e.approved ? "已过审" : "待审卡"}
              </span>
            </li>
          ))}
          {roster.length === 0 && <li className="text-subtle">名单是空的。</li>}
        </ul>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {!state.seated && (
            <button
              className={button}
              disabled={!!busy}
              onClick={() => void act("入座中", "set-roster")}
            >
              入座
            </button>
          )}
          {state.isOwner && !state.started && (
            <>
              <form
                className="flex gap-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  void act(
                    "AI 队友生成并审卡中",
                    "add-ai-seat",
                    wish.trim() ? { request: wish.trim() } : {},
                  );
                  setWish("");
                }}
              >
                <input
                  aria-label="想要什么样的 AI 队友"
                  value={wish}
                  onChange={(e) => setWish(e.target.value)}
                  maxLength={200}
                  placeholder="如：我想要个多金的侦探（可空）"
                  className={input.replace("w-32", "w-56")}
                />
                <button className={button} disabled={!!busy}>
                  加 AI 队友
                </button>
              </form>
              <form
                className="flex gap-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (item.trim()) void act("批准中", "approve", { item: item.trim() });
                  setItem("");
                }}
              >
                <input
                  aria-label="批准例外"
                  value={item}
                  onChange={(e) => setItem(e.target.value)}
                  placeholder="例外，如 会飞的猫"
                  className={input}
                />
                <button className={button} disabled={!!busy}>
                  批准
                </button>
              </form>
              <button
                disabled={!ready || !!busy}
                title={ready ? "" : "所有席位过审后才能开场"}
                onClick={() => void act("开场中", "start-game")}
                className="rounded bg-accent px-3 py-1 font-medium text-on-accent hover:bg-accent-hover disabled:opacity-40"
              >
                开场
              </button>
            </>
          )}
        </div>
        {state.exceptions.length > 0 && (
          <p className="mt-2 text-subtle">
            已批准的例外：{state.exceptions.map((x) => x.item).join("、")}
          </p>
        )}
      </details>
    </>
  );
}
