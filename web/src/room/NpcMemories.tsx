import { useState } from "react";
import type { MemoryView } from "../../../src/adapters/web/protocol.ts";

/**
 * #155 — what the NPCs remember (ADR-0023), for the campaign's owner only.
 * Closed by default and fetched only when opened: the owner may look, but the
 * page never puts it in front of them (it can spoil — 「他其实被骗了」).
 */
export function NpcMemories({ campaign }: { campaign: string }) {
  const [memories, setMemories] = useState<readonly MemoryView[] | "error">();

  const load = async () => {
    try {
      const res = await fetch(`/api/campaigns/${encodeURIComponent(campaign)}/memories`);
      setMemories(res.ok ? ((await res.json()) as MemoryView[]) : "error");
    } catch {
      setMemories("error");
    }
  };

  return (
    <details
      className="border-b border-line-subtle py-2 text-sm"
      onToggle={(e) => {
        if ((e.currentTarget as HTMLDetailsElement).open) void load();
      }}
    >
      <summary className="cursor-pointer text-muted">
        NPC 的回忆<span className="ml-2 text-subtle">只有团主看得到，可能剧透</span>
      </summary>
      {memories === undefined ? (
        <p className="mt-2 text-subtle">读取中…</p>
      ) : memories === "error" ? (
        <p className="mt-2 text-danger">没读到。</p>
      ) : memories.length === 0 ? (
        <p className="mt-2 text-subtle">还没有人做过梦（暂停或安静一阵后才会整理）。</p>
      ) : (
        <ul aria-label="NPC 的回忆" className="mt-2 space-y-3">
          {memories.map((m) => (
            <li key={m.actorId}>
              <p className="font-medium">
                {m.name}
                {m.sealed && <span className="ml-2 text-subtle">已故 · 回忆已封存</span>}
              </p>
              <ul className="mt-1 space-y-1">
                {m.entries.map((e, i) => (
                  <li key={i}>
                    <details>
                      <summary className="cursor-pointer">
                        {e.kind === "belief" && <span className="mr-1 text-info">我相信</span>}
                        {e.text}
                        {(e.source || e.confidence) && (
                          <span className="ml-1 text-subtle">
                            （{[e.source, e.confidence].filter(Boolean).join("，")}）
                          </span>
                        )}
                      </summary>
                      <ul className="mt-1 ml-4 space-y-0.5 text-subtle">
                        {e.cites.map((c) => (
                          <li key={c.seq}>
                            #{c.seq}{" "}
                            {c.prose !== undefined
                              ? `${c.speaker}：${c.prose}`
                              : "（原稿不在记录里）"}
                          </li>
                        ))}
                      </ul>
                    </details>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
