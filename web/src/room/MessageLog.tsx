import { useEffect, useRef, useState } from "react";
import type { Speaker } from "../../../src/adapters/web/protocol.ts";
import { DiceTumble } from "./Dice.tsx";
import { Prose } from "./Prose.tsx";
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
          {p.dice ? (
            <Rolled entry={p} />
          ) : p.speaker.kind === "human" || p.ooc || p.error ? (
            <span className="whitespace-pre-wrap">{p.prose}</span>
          ) : (
            // The first paragraph runs on from the speaker's name, like plain text did.
            <div className="inline [&>p:first-child]:inline">
              <Prose text={p.prose} />
            </div>
          )}
        </li>
      ))}
      <div ref={bottom} />
    </ol>
  );
}

/** #149 — a roll: its dice, then its line. A fresh one tumbles first and the
 *  line (the verdict) waits until they land. */
function Rolled({ entry }: { entry: Entry }) {
  const [landed, setLanded] = useState(!entry.fresh);
  return (
    <>
      <DiceTumble
        dice={entry.dice!}
        fresh={entry.fresh === true}
        onSettled={() => setLanded(true)}
      />
      <span className={`whitespace-pre-wrap ${landed ? "" : "invisible"}`}>{entry.prose}</span>
    </>
  );
}
