import type { ReactNode } from "react";
import { VAULT } from "../../../src/adapters/web/protocol.ts";

/**
 * Title (+ way back to the lobby), connection state, and the room's actions —
 * inline on desktop, behind the 菜单 drawer on a phone (the caller decides).
 */
export function Header({
  home = false,
  lobby = false,
  title,
  campaignTitle,
  campaign,
  scene,
  online,
  actions,
}: {
  /** A page of its own under home (the shelf): its name. */
  title?: string;
  /** The campaign's name (its book's title); its id until the table is read. */
  campaignTitle?: string;
  /** The home page (no way back — it IS home). */
  home?: boolean;
  /** The writing-assistant chat (ADR-0020 #137). */
  lobby?: boolean;
  campaign: string;
  scene: string;
  /** Absent → no connection to speak of (a refused room). */
  online?: boolean;
  actions: ReactNode;
}) {
  return (
    <header className="flex items-center gap-3 border-b border-line-subtle pt-[max(0.75rem,env(safe-area-inset-top))] pb-3">
      <h1 className="min-w-0 flex-1 truncate font-semibold tracking-wide">
        {home ? (
          "Homunculus"
        ) : lobby || title !== undefined ? (
          <>
            <a href="/" className="mr-2 text-subtle hover:text-fg">
              首页
            </a>
            {title ?? "自己聊一本"}
          </>
        ) : (
          <>
            <a href="/" className="mr-2 text-subtle hover:text-fg">
              首页
            </a>
            {campaign === VAULT.campaign ? (
              "开一张卡"
            ) : (
              <>
                {campaignTitle ?? campaign} <span className="text-subtle">/ {scene}</span>
              </>
            )}
          </>
        )}
      </h1>
      {online !== undefined && (
        <span className={`shrink-0 text-xs ${online ? "text-success" : "text-danger"}`}>
          {online ? "已连接" : "连接中…"}
        </span>
      )}
      <div className="flex shrink-0 items-center gap-3">{actions}</div>
    </header>
  );
}
