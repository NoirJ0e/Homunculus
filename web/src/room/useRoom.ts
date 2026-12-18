import { useEffect, useRef, useState } from "react";
import type {
  CampaignState,
  Inbound,
  SceneEvent,
  Speaker,
} from "../../../src/adapters/web/protocol.ts";
import { scenePath, type Drafts, type Entry, type RunCommand, type Waiting } from "./types.ts";

const ERROR_SPEAKER = { actorId: "system:error", name: "出错", kind: "system" } as const;

/** Commands an agent answers (the card assistant comments on a roll, the
 *  verifier gives its verdict, the DM goes on after a check). */
const ANSWERED_COMMANDS = new Set(["chargen", "verify-card", "check"]);
/** Give up on an answer that never came (a crashed query shows as an error). */
const THINKING_TIMEOUT_MS = 180_000;

/**
 * One room's live state and its two inbound paths: the SSE stream (posts, the
 * waiting/check state, card drafts, goto, errors) and POSTs (turns, commands).
 * `chat` rooms (lobby, card room) have no table to read.
 */
export function useRoom(campaign: string, scene: string, chat: boolean) {
  const base = `/api/c/${encodeURIComponent(campaign)}/s/${encodeURIComponent(scene)}`;
  const [posts, setPosts] = useState<Entry[]>([]);
  const [waiting, setWaiting] = useState<Waiting>({ actors: [] });
  const [drafts, setDrafts] = useState<Drafts>();
  // ADR-0018 — the scenario's key characters on stage in this scene.
  const [guests, setGuests] = useState<readonly Speaker[]>([]);
  const [table, setTable] = useState<CampaignState>();
  const [online, setOnline] = useState(false);
  // #116 — a room this player may not follow: the server refuses it (403).
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string>();
  // Something was sent that an agent will answer, and it hasn't yet: the
  // page shows it is being worked on instead of looking dead.
  const [thinking, setThinking] = useState(false);
  // #149 — past the replay: posts now are happening, not being caught up on.
  const live = useRef(false);
  useEffect(() => {
    if (!thinking) return;
    const t = setTimeout(() => setThinking(false), THINKING_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [thinking]);

  const refreshTable = () => {
    if (chat) return;
    void fetch(`/api/campaigns/${encodeURIComponent(campaign)}`)
      .then((r) => (r.ok ? (r.json() as Promise<CampaignState>) : undefined))
      .then(setTable, () => setTable(undefined));
  };
  useEffect(refreshTable, [campaign, chat]);

  useEffect(() => {
    // EventSource reconnects on its own and resends Last-Event-ID, so the
    // server replays exactly the gap — no client bookkeeping needed.
    setPosts([]);
    setGuests([]);
    setForbidden(false);
    const es = new EventSource(`${base}/events`);
    live.current = false;
    es.onopen = () => setOnline(true);
    es.addEventListener("live", () => (live.current = true));
    es.onerror = () => {
      setOnline(false);
      live.current = false;
      // A refused stream is closed for good, and EventSource hides why: ask
      // once more with fetch, which sees the status (and drop the stream).
      if (es.readyState !== EventSource.CLOSED) return;
      const ask = new AbortController();
      void fetch(`${base}/events`, { signal: ask.signal }).then(
        (r) => {
          ask.abort();
          if (r.status === 403) setForbidden(true);
        },
        () => {},
      );
    };
    es.onmessage = (m: MessageEvent<string>) => {
      const ev = JSON.parse(m.data) as SceneEvent;
      if (ev.kind === "post") {
        const fresh = live.current;
        setPosts((p) => [...p, { ...ev, id: Number(m.lastEventId), ...(fresh && { fresh }) }]);
        // Any answer ends the wait — but not my own echo, nor the dice (the
        // agent's take on a roll comes after it).
        if (ev.speaker.kind !== "human" && ev.speaker.name !== "骰子") setThinking(false);
        // The DM may have opened a scene / the table moved on (or the system
        // said the scenario landed): re-read it.
        if (ev.speaker.kind === "dm" || ev.speaker.kind === "system") refreshTable();
      } else if (ev.kind === "goto") location.assign(scenePath(ev.campaign, ev.scene));
      else if (ev.kind === "open") location.assign(ev.path);
      else if (ev.kind === "draft") setDrafts(ev.drafts);
      else if (ev.kind === "presence") setGuests(ev.guests);
      else if (ev.kind === "error") {
        const entry = { kind: "post", speaker: ERROR_SPEAKER, prose: ev.message, error: true };
        setPosts((p) => [...p, { ...entry, id: Number(m.lastEventId) } as Entry]);
        setThinking(false);
      } else {
        setWaiting(ev);
        // The table is waiting on me again: whatever I sent has been taken.
        if (ev.actors.length > 0) setThinking(false);
      }
    };
    return () => es.close();
  }, [base]);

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

  const sendInbound = async (body: Inbound) => {
    // Table talk (OOC) reaches no agent, so nothing will answer it.
    const ok = await postJson("inbound", body);
    if (ok && body.kind !== "ooc") setThinking(true);
    return ok;
  };
  // Control actions; their outcome (e.g. "nothing to roll") comes back as a post.
  const run: RunCommand = async (name, options = {}) => {
    const ok = await postJson("command", { name, options });
    if (ok && ANSWERED_COMMANDS.has(name)) setThinking(true);
    return ok;
  };

  return {
    posts,
    waiting,
    drafts,
    guests,
    table,
    online,
    forbidden,
    error,
    thinking,
    refreshTable,
    sendInbound,
    run,
  };
}
