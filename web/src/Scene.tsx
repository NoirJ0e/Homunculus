import { useEffect, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import type {
  CampaignState,
  CampaignSummary,
  Inbound,
  SceneEvent,
  Speaker,
} from "../../src/adapters/web/protocol.ts";

type PostEvent = Extract<SceneEvent, { kind: "post" }>;
type Waiting = Omit<Extract<SceneEvent, { kind: "waiting" }>, "kind">;
type Drafts = Extract<SceneEvent, { kind: "draft" }>["drafts"];
const scenePath = (campaign: string, scene: string) =>
  `/c/${encodeURIComponent(campaign)}/s/${encodeURIComponent(scene)}`;
type Entry = PostEvent & { readonly id: number; readonly error?: boolean };
const ERROR_SPEAKER = { actorId: "system:error", name: "出错", kind: "system" } as const;

const SPEAKER_STYLE: Record<Speaker["kind"], string> = {
  dm: "text-amber-300",
  human: "text-sky-300",
  ai: "text-emerald-300",
  system: "text-stone-400",
};

/**
 * A room's page. `lobby` = the concierge chat (+ campaign list); a `card-…` scene
 * is the player's card room (assistant chat + live draft + 审卡); else the table.
 */
export function Scene({
  campaign,
  scene,
  lobby = false,
}: {
  campaign: string;
  scene: string;
  lobby?: boolean;
}) {
  const card = scene.startsWith("card-");
  const chat = lobby || card; // a conversation, not the table: no table controls
  const base = `/api/c/${encodeURIComponent(campaign)}/s/${encodeURIComponent(scene)}`;
  const [posts, setPosts] = useState<Entry[]>([]);
  const [waiting, setWaiting] = useState<Waiting>({ actors: [] });
  const [drafts, setDrafts] = useState<Drafts>();
  const [table, setTable] = useState<CampaignState>();
  const refreshTable = () => {
    if (chat) return;
    void fetch(`/api/campaigns/${encodeURIComponent(campaign)}`)
      .then((r) => (r.ok ? (r.json() as Promise<CampaignState>) : undefined))
      .then(setTable, () => setTable(undefined));
  };
  useEffect(refreshTable, [campaign, chat]);
  const [online, setOnline] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string>();
  const bottom = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // EventSource reconnects on its own and resends Last-Event-ID, so the
    // server replays exactly the gap — no client bookkeeping needed.
    setPosts([]);
    const es = new EventSource(`${base}/events`);
    es.onopen = () => setOnline(true);
    es.onerror = () => setOnline(false);
    es.onmessage = (m: MessageEvent<string>) => {
      const ev = JSON.parse(m.data) as SceneEvent;
      if (ev.kind === "post") {
        setPosts((p) => [...p, { ...ev, id: Number(m.lastEventId) }]);
        // The DM may have opened a scene / the table moved on: re-read it.
        if (ev.speaker.kind === "dm") refreshTable();
      } else if (ev.kind === "goto") location.assign(scenePath(ev.campaign, ev.scene));
      else if (ev.kind === "draft") setDrafts(ev.drafts);
      else if (ev.kind === "error") {
        const entry = { kind: "post", speaker: ERROR_SPEAKER, prose: ev.message, error: true };
        setPosts((p) => [...p, { ...entry, id: Number(m.lastEventId) } as Entry]);
      } else setWaiting(ev);
    };
    return () => es.close();
  }, [base]);

  useEffect(() => {
    // Braces matter: scrollIntoView returns a Promise in newer Chromium, and an
    // effect must not return anything but a cleanup function.
    bottom.current?.scrollIntoView({ block: "end" });
  }, [posts.length]);

  async function postJson(path: string, body: unknown): Promise<boolean> {
    setError(undefined);
    const res = await fetch(`${base}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => undefined);
    if (!res?.ok) setError("发送失败，后端没有接收这条消息。");
    return res?.ok ?? false;
  }

  async function send(body: Inbound) {
    // Clear up front: clearing after the await would wipe whatever was typed
    // while the request was in flight. Restore the text if it didn't land.
    if (body.kind !== "pass") setDraft("");
    const ok = await postJson("inbound", body);
    if (!ok && body.kind !== "pass") setDraft((d) => d || body.text);
  }

  // Control actions; their outcome (e.g. "nothing to roll") comes back as a post.
  const command = (name: string, options: Record<string, string> = {}) =>
    void postJson("command", { name, options });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (draft.trim()) void send({ kind: "prose", text: draft });
  };

  const waitingOnMe = waiting.actors.length > 0;
  const check = waitingOnMe ? waiting.check : undefined;

  return (
    <div className="mx-auto flex h-screen max-w-3xl flex-col px-4">
      <header className="flex items-baseline justify-between border-b border-stone-800 py-3">
        {lobby ? (
          <h1 className="font-semibold tracking-wide">Homunculus · 大厅</h1>
        ) : (
          <h1 className="font-semibold tracking-wide">
            <a href="/" className="mr-2 text-stone-500 hover:text-stone-300">
              大厅
            </a>
            {campaign} <span className="text-stone-500">/ {scene}</span>
          </h1>
        )}
        <div className="flex items-baseline gap-3">
          {!chat && (
            <>
              <button
                onClick={() => command("create-character-card")}
                className="rounded border border-stone-700 px-2 py-1 text-sm hover:bg-stone-800"
              >
                开卡
              </button>
              <FreeRoll onRoll={(expr) => command("roll", { expr })} />
            </>
          )}
          <span className={`text-xs ${online ? "text-emerald-400" : "text-rose-400"}`}>
            {online ? "已连接" : "连接中…"}
          </span>
        </div>
      </header>

      {lobby && <CampaignList />}
      {!chat && (
        <TablePanel
          state={table}
          campaign={campaign}
          scene={scene}
          refresh={refreshTable}
          run={(name, options = {}) => postJson("command", { name, options })}
        />
      )}
      {card && (
        <DraftPanel
          drafts={drafts}
          onVerify={() => command("verify-card")}
          onClose={() => command("close-card")}
        />
      )}

      <ol aria-label="消息" className="flex-1 space-y-3 overflow-y-auto py-4">
        {posts.map((p) => (
          <li
            key={p.id}
            role={p.error ? "alert" : undefined}
            className={
              p.error ? "text-sm text-rose-400" : p.ooc ? "text-sm text-stone-500 italic" : ""
            }
          >
            <span className={`mr-2 font-medium ${SPEAKER_STYLE[p.speaker.kind]}`}>
              {p.speaker.name}
            </span>
            {p.ooc && <span className="mr-1 text-xs">[场外]</span>}
            <span className="whitespace-pre-wrap">{p.prose}</span>
          </li>
        ))}
        <div ref={bottom} />
      </ol>

      <p role="status" className="h-6 text-sm text-amber-200">
        {waitingOnMe ? "轮到你了" : ""}
      </p>
      {check && (
        <section
          aria-label="检定"
          className="mb-2 flex items-center gap-3 rounded border border-amber-500/40 bg-amber-500/10 px-4 py-3"
        >
          <span className="flex-1">
            {check.mode === "attack" ? "攻击" : "检定"}：
            <strong className="text-amber-200">{check.skill}</strong>
          </span>
          <button
            onClick={() => command("check")}
            className="rounded bg-amber-500 px-4 py-2 font-medium text-stone-950 hover:bg-amber-400"
          >
            掷骰
          </button>
          <button
            onClick={() => command("check", { advantage: "advantage" })}
            className="rounded border border-amber-500/60 px-3 py-2 hover:bg-amber-500/20"
          >
            优势
          </button>
          <button
            onClick={() => command("check", { advantage: "disadvantage" })}
            className="rounded border border-amber-500/60 px-3 py-2 hover:bg-amber-500/20"
          >
            劣势
          </button>
        </section>
      )}
      {error && (
        <p role="alert" className="text-sm text-rose-400">
          {error}
        </p>
      )}

      {!chat && (
        <Mentions
          draft={draft}
          names={(table?.roster ?? []).filter((e) => e.kind === "ai").map((e) => e.name)}
          onPick={(name) => {
            // Commit the new value first, then keep typing after the mention.
            flushSync(() => setDraft((d) => d.replace(/@[^\s@]*$/, `@${name} `)));
            const el = field.current;
            el?.focus();
            el?.setSelectionRange(el.value.length, el.value.length);
          }}
        />
      )}
      <form onSubmit={submit} className="flex gap-2 border-t border-stone-800 py-3">
        <input
          ref={field}
          aria-label="你的行动"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={4000}
          placeholder={
            lobby
              ? "想跑一个什么样的团？和门房聊聊…"
              : card
                ? "聊聊你的角色：概念、性格、背景…"
                : "描述你的行动…"
          }
          className="flex-1 rounded bg-stone-900 px-3 py-2 outline-none focus:ring-1 focus:ring-amber-400"
        />
        <button className="rounded bg-amber-500 px-4 py-2 font-medium text-stone-950 hover:bg-amber-400">
          {chat ? "发送" : "行动"}
        </button>
        {!chat && (
          <>
            <button
              type="button"
              onClick={() => draft.trim() && void send({ kind: "ooc", text: draft })}
              className="rounded border border-stone-700 px-3 py-2 text-stone-300 hover:bg-stone-800"
            >
              场外
            </button>
            <button
              type="button"
              onClick={() => void send({ kind: "pass" })}
              className="rounded border border-stone-700 px-3 py-2 text-stone-300 hover:bg-stone-800"
            >
              过
            </button>
          </>
        )}
      </form>
    </div>
  );
}

/** A free roll not tied to any check (BCDice expression, e.g. 2d6 / 1d20+3). */
function FreeRoll({ onRoll }: { onRoll: (expr: string) => void }) {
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
        className="w-20 rounded bg-stone-900 px-2 py-1 text-sm outline-none focus:ring-1 focus:ring-amber-400"
      />
      <button className="rounded border border-stone-700 px-2 py-1 text-sm hover:bg-stone-800">
        掷
      </button>
    </form>
  );
}

/** The lobby's existing campaigns; each opens its main scene. */
function CampaignList() {
  const [list, setList] = useState<readonly CampaignSummary[]>();
  useEffect(() => {
    void fetch("/api/campaigns")
      .then((r) => r.json() as Promise<CampaignSummary[]>)
      .then(setList, () => setList([]));
  }, []);
  if (list === undefined) return null;
  return (
    <nav aria-label="战役" className="border-b border-stone-800 py-3 text-sm">
      {list.length === 0 ? (
        <p className="text-stone-500">还没有战役。和门房聊聊，开第一场团。</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {list.map((c) => (
            <li key={c.id}>
              <a
                href={scenePath(c.id, "main")}
                className="block rounded border border-stone-700 px-3 py-1 hover:bg-stone-800"
              >
                {c.title}
              </a>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}

/** The card room's live PENDING draft + the 审卡 / leave controls. */
function DraftPanel({
  drafts,
  onVerify,
  onClose,
}: {
  drafts: Drafts | undefined;
  onVerify: () => void;
  onClose: () => void;
}) {
  const persona = drafts?.soul?.personaCore;
  const sheet = drafts?.sheet;
  const stats = { ...sheet?.attributes, ...sheet?.skills };
  const facts = [
    sheet?.occupation,
    sheet?.race,
    sheet?.characterClass,
    sheet?.level !== undefined ? `${sheet.level} 级` : undefined,
  ].filter(Boolean);
  return (
    <section aria-label="角色卡草稿" className="border-b border-stone-800 py-3 text-sm">
      {persona ? (
        <div className="space-y-1">
          <p>
            <strong className="text-base text-sky-300">{persona.name}</strong>
            <span className="ml-2 text-stone-400">{persona.temperament}</span>
            {facts.length > 0 && <span className="ml-2 text-stone-500">{facts.join(" · ")}</span>}
          </p>
          {persona.goals.length > 0 && (
            <p className="text-stone-400">目标：{persona.goals.join("；")}</p>
          )}
          {sheet?.proficiencies && sheet.proficiencies.length > 0 && (
            <p className="text-stone-400">熟练：{sheet.proficiencies.join("、")}</p>
          )}
          {Object.keys(stats).length > 0 && (
            <p className="text-stone-500">
              {Object.entries(stats)
                .map(([k, v]) => `${k} ${v}`)
                .join(" · ")}
            </p>
          )}
        </div>
      ) : (
        <p className="text-stone-500">还没有草稿——和开卡向导聊定人设后，它会出现在这里。</p>
      )}
      <div className="mt-2 flex gap-2">
        <button
          onClick={onVerify}
          disabled={!persona}
          className="rounded bg-sky-500 px-3 py-1 font-medium text-stone-950 hover:bg-sky-400 disabled:opacity-40"
        >
          提交审卡
        </button>
        <button
          onClick={onClose}
          className="rounded border border-stone-700 px-3 py-1 hover:bg-stone-800"
        >
          关闭
        </button>
      </div>
    </section>
  );
}

/**
 * The campaign's table: who is seated and 过审, and the owner's controls — seat
 * yourself, add an AI teammate, sanction an exception, and 开场 (enabled only
 * once every seat passed; the server re-checks — the page is not the gate).
 */
function TablePanel({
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
  run: (name: string, options?: Record<string, string>) => Promise<boolean>;
}) {
  const [busy, setBusy] = useState<string>();
  const [archetype, setArchetype] = useState("");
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
  const input =
    "w-32 rounded bg-stone-900 px-2 py-1 outline-none focus:ring-1 focus:ring-amber-400";
  const button = "rounded border border-stone-700 px-2 py-1 hover:bg-stone-800 disabled:opacity-40";

  return (
    <>
      <nav
        aria-label="场景"
        className="flex flex-wrap gap-2 border-b border-stone-800 py-2 text-sm"
      >
        {state.scenes.map((s) =>
          s === scene ? (
            <span key={s} aria-current="page" className="rounded bg-stone-800 px-2 py-1">
              {s}
            </span>
          ) : (
            <a
              key={s}
              href={scenePath(campaign, s)}
              className="rounded border border-stone-800 px-2 py-1 hover:bg-stone-800"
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
      <details open={!state.started} className="border-b border-stone-800 py-2 text-sm">
        <summary className="cursor-pointer text-stone-400">
          战役 · {state.title}
          {state.started && !state.paused && <span className="ml-2 text-emerald-400">已开场</span>}
          {state.paused && <span className="ml-2 text-sky-300">已暂停</span>}
          {busy && <span className="ml-2 text-amber-300">{busy}…</span>}
        </summary>
        <ul aria-label="名单" className="mt-2 flex flex-wrap gap-2">
          {roster.map((e) => (
            <li key={e.actorId} className="rounded border border-stone-800 px-2 py-1">
              {e.name}
              <span className="ml-1 text-stone-500">{e.kind === "ai" ? "AI" : "玩家"}</span>
              <span className={`ml-1 ${e.approved ? "text-emerald-400" : "text-amber-300"}`}>
                {e.approved ? "已过审" : "待审卡"}
              </span>
            </li>
          ))}
          {roster.length === 0 && <li className="text-stone-500">名单是空的。</li>}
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
                    archetype.trim() ? { archetype: archetype.trim() } : {},
                  );
                  setArchetype("");
                }}
              >
                <input
                  aria-label="AI 队友职业"
                  value={archetype}
                  onChange={(e) => setArchetype(e.target.value)}
                  placeholder="职业（可空）"
                  className={input}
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
                className="rounded bg-amber-500 px-3 py-1 font-medium text-stone-950 hover:bg-amber-400 disabled:opacity-40"
              >
                开场
              </button>
            </>
          )}
        </div>
        {state.exceptions.length > 0 && (
          <p className="mt-2 text-stone-500">
            已批准的例外：{state.exceptions.map((x) => x.item).join("、")}
          </p>
        )}
      </details>
    </>
  );
}

/** `@` completion: while the draft ends in "@…", offer the matching AI teammates.
 *  The engine reads a mention by the teammate's name in the prose (#57). */
function Mentions({
  draft,
  names,
  onPick,
}: {
  draft: string;
  names: readonly string[];
  onPick: (name: string) => void;
}) {
  const typed = /@([^\s@]*)$/.exec(draft)?.[1];
  if (typed === undefined) return null;
  const hits = names.filter((n) => n.startsWith(typed));
  if (hits.length === 0) return null;
  return (
    <ul aria-label="提及" className="flex gap-2 pt-2 text-sm">
      {hits.map((n) => (
        <li key={n}>
          <button
            type="button"
            onClick={() => onPick(n)}
            className="rounded border border-emerald-700 px-2 py-1 text-emerald-300 hover:bg-emerald-900/40"
          >
            @{n}
          </button>
        </li>
      ))}
    </ul>
  );
}
