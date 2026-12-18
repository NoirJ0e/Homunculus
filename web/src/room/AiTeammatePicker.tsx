import { useEffect, useState } from "react";
import type { AiTeammateView } from "../../../src/adapters/web/protocol.ts";

/** 「3 天前」 — how long ago, coarsely. */
export function ago(iso: string, now = Date.now()): string {
  const min = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (min < 1) return "刚刚";
  if (min < 60) return `${min} 分钟前`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} 小时前`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} 天前`;
  const m = Math.floor(d / 30);
  return m < 12 ? `${m} 个月前` : `${Math.floor(m / 12)} 年前`;
}

/**
 * ADR-0023 #159 — one's own AI teammates, to bring to this table: who, what
 * they do, and (on the right) the last campaign with them and how long ago.
 * The server sorts them (those who came through a campaign first, then by
 * name); `version` refetches after the roster changes.
 */
export function AiTeammatePicker({
  campaign,
  version,
  busy,
  onPick,
}: {
  campaign: string;
  version: number;
  busy: boolean;
  onPick: (id: string, name: string) => void;
}) {
  const [list, setList] = useState<readonly AiTeammateView[]>();
  useEffect(() => {
    let live = true;
    void fetch(`/api/campaigns/${encodeURIComponent(campaign)}/ai-teammates`)
      .then((r) => (r.ok ? (r.json() as Promise<AiTeammateView[]>) : []))
      .catch(() => [])
      .then((l) => live && setList(l));
    return () => {
      live = false;
    };
  }, [campaign, version]);

  if (!list || list.length === 0) return null;
  return (
    <ul aria-label="你的 AI 队友" className="mt-2 w-full space-y-1">
      {list.map((t) => (
        <li
          key={t.id}
          className="flex items-center gap-2 rounded border border-line-subtle px-2 py-1"
        >
          <span>{t.name}</span>
          {t.occupation && <span className="text-subtle">{t.occupation}</span>}
          {t.last && (
            <span className="ml-auto text-xs text-muted" aria-label={`和${t.name}上次`}>
              《{t.last.title}》· {ago(t.last.at)}
            </span>
          )}
          <button
            className={`${t.last ? "" : "ml-auto"} rounded border border-line px-2 py-0.5 hover:bg-hover disabled:opacity-40`}
            disabled={busy}
            onClick={() => onPick(t.id, t.name)}
          >
            带上
          </button>
        </li>
      ))}
    </ul>
  );
}
