import { useState } from "react";
import type { CampaignState } from "../../../src/adapters/web/protocol.ts";
import { scenePath, type RunCommand } from "./types.ts";
import { HouseRulePicker, useApplicableRules } from "../HouseRulePicker.tsx";
import { NpcMemories } from "./NpcMemories.tsx";
import { AiTeammatePicker } from "./AiTeammatePicker.tsx";

/**
 * The campaign's table: who is seated and 过审, and the owner's controls — seat
 * yourself, add an AI teammate, sanction an exception, and 开场 (enabled only
 * once every seat passed; the server re-checks — the page is not the gate).
 * ADR-0022 #147 — the table's 村规, for everyone to see; the owner can still
 * change them until the table opens. #140 — with a 机制村规 that keeps
 * something per character (「暂存的大成功」), what each seat holds.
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
  // #48 — how many AI teammates one click adds.
  const [seats, setSeats] = useState(1);
  const [item, setItem] = useState("");
  // #147 — the owner's 村规 editor (open, and what is ticked in it).
  const [rulesOpen, setRulesOpen] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const canEditRules = !!state?.isOwner && !state.started && !state.rulesLocked;
  const applicable = useApplicableRules(state?.system, canEditRules && rulesOpen);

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
            {state.prep.state === "adapting" ? (
              <span className="text-warning">
                团本：《{state.prep.title}》按这桌的卡改编中<span className="animate-pulse">…</span>
              </span>
            ) : state.prep.state === "ready" ? (
              <span className="text-success">
                团本：《{state.prep.title}》已就绪
                {state.prep.adaptedFor && !state.prep.unadapted && "（已按这桌改编）"}
              </span>
            ) : (
              // ADR-0020 — nothing to retry: a new campaign from the shelf is the way out.
              <span className="text-danger">
                团本：备团失败——{state.prep.reason}回首页从书架选一本，开一场新团。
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
              {e.vitals && (
                // ADR-0023 #157 — the engine's 体力 and what it means.
                <span
                  className={`ml-1 ${e.vitals.status ? "text-danger" : "text-subtle"}`}
                  aria-label={`${e.name}的体力`}
                >
                  体力 {e.vitals.hp}/{e.vitals.max}
                  {e.vitals.status && ` ${e.vitals.status}`}
                </span>
              )}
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
              {/* #159 — one's own AI teammates, to bring back. */}
              <AiTeammatePicker
                campaign={state.id}
                version={roster.length}
                busy={!!busy}
                onPick={(card, name) => void act(`「${name}」审卡中`, "add-ai-seat", { card })}
              />
              <form
                className="flex flex-wrap gap-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  void act(
                    seats > 1 ? `${seats} 个 AI 队友生成并审卡中` : "AI 队友生成并审卡中",
                    "add-ai-seat",
                    {
                      ...(wish.trim() && { request: wish.trim() }),
                      ...(seats > 1 && { count: String(seats) }),
                    },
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
                <select
                  aria-label="加几个"
                  value={seats}
                  onChange={(e) => setSeats(Number(e.target.value))}
                  className={button}
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n} 个
                    </option>
                  ))}
                </select>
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
        {(state.houseRules.length > 0 || canEditRules) && (
          <div role="group" aria-label="村规" className="mt-2 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted">村规：</span>
              {state.houseRules.length > 0 ? (
                <ul aria-label="本团村规" className="contents">
                  {state.houseRules.map((r) => (
                    <li key={r.id} className="rounded border border-line-subtle px-2 py-1">
                      {r.label}
                      <span className="ml-1 text-subtle">v{r.version}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="text-subtle">没启用</span>
              )}
              {canEditRules && !rulesOpen && (
                <button
                  className={button}
                  disabled={!!busy}
                  onClick={() => {
                    setChosen(new Set(state.houseRules.map((r) => r.id)));
                    setRulesOpen(true);
                  }}
                >
                  改村规
                </button>
              )}
            </div>
            {state.resources && state.resources.length > 0 && (
              // #140 — what each seat holds under the 机制村规 (this campaign only).
              <ul aria-label="角色资源" className="flex flex-wrap gap-2">
                {state.resources.map((s) => (
                  <li key={s.actorId} className="rounded border border-line-subtle px-2 py-1">
                    {s.name}
                    {s.items.map((i) => (
                      <span key={i.label} className="ml-1 text-subtle">
                        {i.label} {i.count}/{i.max}
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
            )}
            {canEditRules && rulesOpen && (
              <form
                aria-label="改村规"
                className="space-y-2 rounded border border-line-subtle px-2 py-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  setRulesOpen(false);
                  void act("村规保存中", "set-house-rules", { houseRules: [...chosen].join(",") });
                }}
              >
                {applicable === undefined ? (
                  <p className="text-subtle">读取中…</p>
                ) : (
                  <HouseRulePicker
                    rules={applicable}
                    chosen={chosen}
                    onChange={setChosen}
                    legend="开场前可以改；开场后锁定"
                  />
                )}
                <div className="flex flex-wrap gap-2">
                  <button className={button} disabled={!!busy || applicable === undefined}>
                    存下
                  </button>
                  <button type="button" className={button} onClick={() => setRulesOpen(false)}>
                    取消
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
        {state.exceptions.length > 0 && (
          <p className="mt-2 text-subtle">
            已批准的例外：{state.exceptions.map((x) => x.item).join("、")}
          </p>
        )}
      </details>
      {state.isOwner && state.started && <NpcMemories campaign={state.id} />}
    </>
  );
}
