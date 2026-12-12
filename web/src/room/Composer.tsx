import { useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import type { Inbound } from "../../../src/adapters/web/protocol.ts";
import { Mentions } from "./Mentions.tsx";

const PLACEHOLDER = {
  lobby: "想跑一个什么样的团？和门房聊聊…",
  card: "聊聊你的角色：概念、性格、背景…",
  table: "描述你的行动…",
} as const;

/**
 * The input row. At the table: 行动 (in-character), 场外 (OOC — shown, never
 * reaches the engine) and 过 (an explicit pass, distinct from silence,
 * ADR-0003), plus @ completion of AI teammates. Elsewhere it is a plain chat.
 */
export function Composer({
  mode,
  mentionNames,
  onSend,
}: {
  mode: keyof typeof PLACEHOLDER;
  mentionNames: readonly string[];
  onSend: (body: Inbound) => Promise<boolean>;
}) {
  const table = mode === "table";
  const [draft, setDraft] = useState("");
  const field = useRef<HTMLInputElement>(null);

  async function send(body: Inbound) {
    // Clear up front: clearing after the await would wipe whatever was typed
    // while the request was in flight. Restore the text if it didn't land.
    if (body.kind !== "pass") setDraft("");
    const ok = await onSend(body);
    if (!ok && body.kind !== "pass") setDraft((d) => d || body.text);
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (draft.trim()) void send({ kind: "prose", text: draft });
  };

  return (
    <>
      {table && (
        <Mentions
          draft={draft}
          names={mentionNames}
          onPick={(name) => {
            // Commit the new value first, then keep typing after the mention.
            flushSync(() => setDraft((d) => d.replace(/@[^\s@]*$/, `@${name} `)));
            const el = field.current;
            el?.focus();
            el?.setSelectionRange(el.value.length, el.value.length);
          }}
        />
      )}
      <form
        onSubmit={submit}
        className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 border-t border-line-subtle pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:flex"
      >
        <input
          ref={field}
          aria-label="你的行动"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={4000}
          placeholder={PLACEHOLDER[mode]}
          className="min-w-0 flex-1 rounded bg-sunken px-3 py-2 outline-none focus:ring-1 focus:ring-ring"
        />
        <button className="rounded bg-accent px-4 py-2 font-medium text-on-accent hover:bg-accent-hover">
          {table ? "行动" : "发送"}
        </button>
        {table && (
          <div className="col-span-2 flex gap-2 md:contents">
            <button
              type="button"
              onClick={() => draft.trim() && void send({ kind: "ooc", text: draft })}
              className="rounded border border-line px-3 py-2 text-muted hover:bg-hover"
            >
              场外
            </button>
            <button
              type="button"
              onClick={() => void send({ kind: "pass" })}
              className="rounded border border-line px-3 py-2 text-muted hover:bg-hover"
            >
              过
            </button>
          </div>
        )}
      </form>
    </>
  );
}
