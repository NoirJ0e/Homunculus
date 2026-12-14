import { useEffect, useState } from "react";
import type { CampaignSummary } from "../../../src/adapters/web/protocol.ts";
import { scenePath } from "./types.ts";

/** The lobby's existing campaigns; each opens its main scene. Re-fetched
 *  whenever the room (re)connects: a list asked for while the server was
 *  restarting would otherwise stay missing, leaving only the concierge. */
export function CampaignList({ online }: { online: boolean }) {
  const [list, setList] = useState<readonly CampaignSummary[]>();
  useEffect(() => {
    if (!online) return;
    let live = true;
    void fetch("/api/campaigns")
      .then((r) => (r.ok ? (r.json() as Promise<CampaignSummary[]>) : Promise.reject(r)))
      // A failed fetch keeps what we had — it must not claim there are none.
      .then(
        (l) => live && setList(l),
        () => {},
      );
    return () => {
      live = false;
    };
  }, [online]);
  if (list === undefined) return null;
  return (
    <nav aria-label="战役" className="border-b border-line-subtle py-3 text-sm">
      {list.length === 0 ? (
        <p className="text-subtle">还没有战役。和门房聊聊，开第一场团。</p>
      ) : (
        <ul className="grid gap-2 md:flex md:flex-wrap">
          {list.map((c) => (
            <li key={c.id}>
              <a
                href={scenePath(c.id, "main")}
                className="flex rounded border border-line px-3 py-2 hover:bg-hover md:py-1"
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
