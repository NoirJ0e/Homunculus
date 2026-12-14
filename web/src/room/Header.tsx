import type { ReactNode } from "react";
import { VAULT } from "../../../src/adapters/web/protocol.ts";

/**
 * Title (+ way back to the lobby), connection state, and the room's actions —
 * inline on desktop, behind the 菜单 drawer on a phone (the caller decides).
 */
export function Header({
  home = false,
  lobby = false,
  campaign,
  scene,
  online,
  actions,
}: {
  /** The home page (no way back — it IS home). */
  home?: boolean;
  /** 找一场团: the campaign list + the concierge. */
  lobby?: boolean;
  campaign: string;
  scene: string;
  online: boolean;
  actions: ReactNode;
}) {
  return (
    <header className="flex items-center gap-3 border-b border-line-subtle pt-[max(0.75rem,env(safe-area-inset-top))] pb-3">
      <h1 className="min-w-0 flex-1 truncate font-semibold tracking-wide">
        {home ? (
          "Homunculus"
        ) : lobby ? (
          <>
            <a href="/" className="mr-2 text-subtle hover:text-fg">
              首页
            </a>
            找一场团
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
                {campaign} <span className="text-subtle">/ {scene}</span>
              </>
            )}
          </>
        )}
      </h1>
      <span className={`shrink-0 text-xs ${online ? "text-success" : "text-danger"}`}>
        {online ? "已连接" : "连接中…"}
      </span>
      <div className="flex shrink-0 items-center gap-3">{actions}</div>
    </header>
  );
}
