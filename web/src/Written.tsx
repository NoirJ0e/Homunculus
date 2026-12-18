import { useState } from "react";
import { LOBBY, type ShelfBookView } from "../../src/adapters/web/protocol.ts";
import { Header } from "./room/Header.tsx";
import { HouseRulePicker, useApplicableRules } from "./HouseRulePicker.tsx";
import { recommendedChoice } from "./recommendedRules.ts";
import { useRoom } from "./room/useRoom.ts";
import { useList } from "./useList.ts";
import { ThemeToggle } from "./ThemeToggle.tsx";

/**
 * A book was written and put on your shelf (ADR-0020 #137): open a campaign
 * with it now, or go look at the whole shelf and pick another.
 * ADR-0022 #148 — when there are 村规 for its system they show here to tick,
 * the ones the book recommends already ticked.
 */
export function Written({ book }: { book: string }) {
  const room = useRoom(LOBBY.campaign, LOBBY.scene, true);
  const books = useList<ShelfBookView>("/api/shelf", room.online);
  const b = books?.find((x) => x.id === book);
  const rules = useApplicableRules(b?.system, room.online);
  // Untouched, the ticks are the book's recommendations (once both are in).
  const [picked, setPicked] = useState<ReadonlySet<string>>();
  const chosen = picked ?? recommendedChoice(b?.houseRules ?? [], rules ?? []);
  const [busy, setBusy] = useState(false);
  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col px-4">
      <Header title="写好了" campaign="" scene="" online={room.online} actions={<ThemeToggle />} />
      {books === undefined ? null : !b ? (
        <p className="py-4 text-sm text-subtle">书架上没有这本。</p>
      ) : (
        <section aria-label="写好的本" className="space-y-3 py-6">
          <p className="text-sm text-success">已放进你的书架</p>
          <h2 className="text-lg font-semibold">《{b.title}》</h2>
          <p className="text-sm text-muted">
            {b.systemLabel} · v{b.version} — {b.premise}
          </p>
          {rules !== undefined && rules.length > 0 && (
            <div className="text-sm">
              <HouseRulePicker
                rules={rules}
                chosen={chosen}
                onChange={setPicked}
                recommended={new Set(b.houseRules.map((r) => r.id))}
              />
            </div>
          )}
          <div className="flex flex-wrap gap-3 pt-2">
            <button
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void room
                  .run("open-campaign", {
                    book: b.id,
                    version: String(b.version),
                    ...(chosen.size > 0 && { houseRules: [...chosen].join(",") }),
                  })
                  .finally(() => setBusy(false));
              }}
              className="rounded bg-accent px-4 py-2 font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50"
            >
              立刻用它开团
            </button>
            <a
              href="/new"
              className="rounded border border-line px-4 py-2 font-medium hover:bg-hover"
            >
              去书架看看
            </a>
          </div>
        </section>
      )}
      {room.error && (
        <p role="alert" className="text-sm text-danger">
          {room.error}
        </p>
      )}
    </div>
  );
}
