import { useEffect, useState } from "react";
import type { CampaignState, Inbound, SceneEvent } from "../../../src/adapters/web/protocol.ts";
import { scenePath, type Drafts, type Entry, type RunCommand, type Waiting } from "./types.ts";

const ERROR_SPEAKER = { actorId: "system:error", name: "出错", kind: "system" } as const;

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
  const [table, setTable] = useState<CampaignState>();
  const [online, setOnline] = useState(false);
  const [error, setError] = useState<string>();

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

  const sendInbound = (body: Inbound) => postJson("inbound", body);
  // Control actions; their outcome (e.g. "nothing to roll") comes back as a post.
  const run: RunCommand = (name, options = {}) => postJson("command", { name, options });

  return { posts, waiting, drafts, table, online, error, refreshTable, sendInbound, run };
}
