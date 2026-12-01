import { useEffect, useRef, useState, type FormEvent } from "react";
import type {
  CampaignSummary,
  Inbound,
  SceneEvent,
  Speaker,
} from "../../src/adapters/web/protocol.ts";

type PostEvent = Extract<SceneEvent, { kind: "post" }>;
type Waiting = Omit<Extract<SceneEvent, { kind: "waiting" }>, "kind">;
const scenePath = (campaign: string, scene: string) =>
  `/c/${encodeURIComponent(campaign)}/s/${encodeURIComponent(scene)}`;
type Entry = PostEvent & { readonly id: number };

const SPEAKER_STYLE: Record<Speaker["kind"], string> = {
  dm: "text-amber-300",
  human: "text-sky-300",
  ai: "text-emerald-300",
  system: "text-stone-400",
};

/** A room's page. `lobby` = the concierge chat: no table controls, plus the campaign list. */
export function Scene({
  campaign,
  scene,
  lobby = false,
}: {
  campaign: string;
  scene: string;
  lobby?: boolean;
}) {
  const base = `/api/c/${encodeURIComponent(campaign)}/s/${encodeURIComponent(scene)}`;
  const [posts, setPosts] = useState<Entry[]>([]);
  const [waiting, setWaiting] = useState<Waiting>({ actors: [] });
  const [online, setOnline] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string>();
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // EventSource reconnects on its own and resends Last-Event-ID, so the
    // server replays exactly the gap — no client bookkeeping needed.
    setPosts([]);
    const es = new EventSource(`${base}/events`);
    es.onopen = () => setOnline(true);
    es.onerror = () => setOnline(false);
    es.onmessage = (m: MessageEvent<string>) => {
      const ev = JSON.parse(m.data) as SceneEvent;
      if (ev.kind === "post") setPosts((p) => [...p, { ...ev, id: Number(m.lastEventId) }]);
      else if (ev.kind === "goto") location.assign(scenePath(ev.campaign, ev.scene));
      else setWaiting(ev);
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
          {!lobby && <FreeRoll onRoll={(expr) => command("roll", { expr })} />}
          <span className={`text-xs ${online ? "text-emerald-400" : "text-rose-400"}`}>
            {online ? "已连接" : "连接中…"}
          </span>
        </div>
      </header>

      {lobby && <CampaignList />}

      <ol aria-label="消息" className="flex-1 space-y-3 overflow-y-auto py-4">
        {posts.map((p) => (
          <li key={p.id} className={p.ooc ? "text-sm text-stone-500 italic" : ""}>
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

      <form onSubmit={submit} className="flex gap-2 border-t border-stone-800 py-3">
        <input
          aria-label="你的行动"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={4000}
          placeholder={lobby ? "想跑一个什么样的团？和门房聊聊…" : "描述你的行动…"}
          className="flex-1 rounded bg-stone-900 px-3 py-2 outline-none focus:ring-1 focus:ring-amber-400"
        />
        <button className="rounded bg-amber-500 px-4 py-2 font-medium text-stone-950 hover:bg-amber-400">
          {lobby ? "发送" : "行动"}
        </button>
        {!lobby && (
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
