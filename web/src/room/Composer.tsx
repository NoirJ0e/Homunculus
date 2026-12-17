import { useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import type { Inbound } from "../../../src/adapters/web/protocol.ts";
import { Mentions } from "./Mentions.tsx";

const PLACEHOLDER = {
  lobby: "想写一本什么样的本？和写本助手聊聊…",
  card: "聊聊你的角色：概念、性格、背景…",
  table: "描述你的行动…",
  ooc: "场外发言…",
} as const;

/**
 * The input row. Whatever goes on screen is sent by the one submit button (or
 * Enter). At the table that is 行动 (an in-character turn), unless the 场外
 * toggle is on: then the line is OOC — shown, never handed to the DM, not a
 * turn — and the row turns info-blue with a hint saying so. The toggle stays on
 * until switched off. 过 is an explicit pass (distinct from silence, ADR-0003).
 * Plus @ completion of AI teammates. Elsewhere it is a plain chat.
 */
export function Composer({
  mode,
  mentionNames,
  onSend,
}: {
  mode: "lobby" | "card" | "table";
  mentionNames: readonly string[];
  onSend: (body: Inbound) => Promise<boolean>;
}) {
  const table = mode === "table";
  const [draft, setDraft] = useState("");
  const [ooc, setOoc] = useState(false);
  const offTable = table && ooc;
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
    if (draft.trim()) void send({ kind: offTable ? "ooc" : "prose", text: draft });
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
      {offTable && (
        <p id="ooc-hint" className="pt-2 text-sm text-info">
          场外模式：不会交给 DM，也不算你的回合。再点「场外」回到角色发言。
        </p>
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
          placeholder={PLACEHOLDER[offTable ? "ooc" : mode]}
          aria-describedby={offTable ? "ooc-hint" : undefined}
          className={`min-w-0 flex-1 rounded bg-sunken px-3 py-2 outline-none ${
            offTable ? "ring-1 ring-info" : "focus:ring-1 focus:ring-ring"
          }`}
        />
        <button
          className={`rounded px-4 py-2 font-medium ${
            offTable
              ? "bg-info text-on-info hover:bg-info/85"
              : "bg-accent text-on-accent hover:bg-accent-hover"
          }`}
        >
          {table && !ooc ? "行动" : "发送"}
        </button>
        {table && (
          <div className="col-span-2 flex gap-2 md:contents">
            <button
              type="button"
              aria-pressed={ooc}
              onClick={() => {
                setOoc((on) => !on);
                field.current?.focus();
              }}
              className={`rounded border px-3 py-2 ${
                ooc
                  ? "border-info bg-info text-on-info hover:bg-info/85"
                  : "border-line text-muted hover:bg-hover"
              }`}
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
