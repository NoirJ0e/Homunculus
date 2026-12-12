import { useEffect, useRef } from "react";
import type { Speaker } from "../../../src/adapters/web/protocol.ts";
import type { Entry } from "./types.ts";

const SPEAKER_STYLE: Record<Speaker["kind"], string> = {
  dm: "text-dm",
  human: "text-human",
  ai: "text-ai",
  system: "text-system",
};

/** The room's record, newest at the bottom (kept in view as posts arrive). */
export function MessageLog({ posts }: { posts: readonly Entry[] }) {
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Braces matter: scrollIntoView returns a Promise in newer Chromium, and an
    // effect must not return anything but a cleanup function.
    bottom.current?.scrollIntoView({ block: "end" });
  }, [posts.length]);
  return (
    <ol aria-label="消息" className="flex-1 space-y-3 overflow-y-auto py-4">
      {posts.map((p) => (
        <li
          key={p.id}
          role={p.error ? "alert" : undefined}
          className={p.error ? "text-sm text-danger" : p.ooc ? "text-sm text-subtle italic" : ""}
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
  );
}
