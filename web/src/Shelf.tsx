import { useEffect, useState } from "react";
import { LOBBY, type ShelfBookView } from "../../src/adapters/web/protocol.ts";
import { Header } from "./room/Header.tsx";
import { useRoom } from "./room/useRoom.ts";
import { ThemeToggle } from "./ThemeToggle.tsx";

/**
 * 「开一场新团」(ADR-0020 #136): the books on your shelf — public ones and
 * your own — and 「用这本开团」. The book decides the rule system; the new
 * campaign keeps the version shown. Or write one of your own first.
 */
export function Shelf() {
  // The lobby room carries the command and the goto it sends back.
  const room = useRoom(LOBBY.campaign, LOBBY.scene, true);
  const [books, setBooks] = useState<readonly ShelfBookView[]>();
  const [busy, setBusy] = useState<string>();
  useEffect(() => {
    if (!room.online) return;
    let live = true;
    void fetch("/api/shelf")
      .then((r) => (r.ok ? (r.json() as Promise<ShelfBookView[]>) : Promise.reject(r)))
      .then(
        (b) => live && setBooks(b),
        () => {},
      );
    return () => {
      live = false;
    };
  }, [room.online]);
  const open = async (b: ShelfBookView) => {
    setBusy(b.id);
    await room.run("open-campaign", { book: b.id, version: String(b.version) });
    setBusy(undefined);
  };
  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col px-4">
      <Header
        title="开一场新团"
        campaign=""
        scene=""
        online={room.online}
        actions={<ThemeToggle />}
      />
      <section aria-label="书架" className="space-y-2 py-4 text-sm">
        <h2 className="font-medium text-muted">从书架选一本</h2>
        {books === undefined ? null : books.length === 0 ? (
          <p className="text-subtle">书架还是空的。自己聊一本吧。</p>
        ) : (
          <ul className="space-y-2">
            {books.map((b) => (
              <li
                key={b.id}
                className="flex flex-wrap items-start gap-x-3 gap-y-1 rounded border border-line px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-baseline gap-x-2">
                    <strong>《{b.title}》</strong>
                    <span className="text-subtle">
                      {b.systemLabel} · v{b.version}
                      {b.mine ? " · 我的" : " · 公共"}
                    </span>
                  </p>
                  <p className="text-muted">{b.premise}</p>
                </div>
                <button
                  disabled={busy !== undefined}
                  onClick={() => void open(b)}
                  className="shrink-0 rounded bg-accent px-3 py-1 font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50"
                >
                  用这本开团
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="border-t border-line-subtle py-4 text-sm">
        <h2 className="mb-2 font-medium text-muted">书架上没有想跑的？</h2>
        <a
          href="/find"
          className="inline-block rounded border border-line px-4 py-2 font-medium hover:bg-hover"
        >
          自己聊一本
        </a>
      </section>
      {room.error && (
        <p role="alert" className="text-sm text-danger">
          {room.error}
        </p>
      )}
    </div>
  );
}
