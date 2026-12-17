import { useEffect, useState } from "react";
import { LOBBY, type ShelfBookView, type WritingJobView } from "../../src/adapters/web/protocol.ts";
import { Header } from "./room/Header.tsx";
import { useRoom } from "./room/useRoom.ts";
import { ThemeToggle } from "./ThemeToggle.tsx";

/** GET a list once the room is online (and again on reconnect); a failed
 *  fetch keeps what we had. */
export function useList<T>(
  url: string,
  online: boolean,
  /** Change it to fetch again. */
  again: unknown = 0,
): readonly T[] | undefined {
  const [list, setList] = useState<readonly T[]>();
  useEffect(() => {
    if (!online) return;
    let live = true;
    void fetch(url)
      .then((r) => (r.ok ? (r.json() as Promise<T[]>) : Promise.reject(r)))
      .then(
        (l) => live && setList(l),
        () => {},
      );
    return () => {
      live = false;
    };
  }, [url, online, again]);
  return list;
}

/**
 * 「开一场新团」(ADR-0020 #136): the books on your shelf — public ones and
 * your own — and 「用这本开团」. The book decides the rule system; the new
 * campaign keeps the version shown. Or write one of your own first (#137):
 * books being written show here too, and a failed one can be retried.
 */
export function Shelf() {
  // The lobby room carries the command and the goto it sends back.
  const room = useRoom(LOBBY.campaign, LOBBY.scene, true);
  const books = useList<ShelfBookView>("/api/shelf", room.online);
  // #137 — a book being written: look again every few seconds (and right
  // after a retry) so its progress shows; when it is done the writer sends
  // this page to its success page.
  const [tick, setTick] = useState(0);
  const writing = useList<WritingJobView>("/api/writing", room.online, tick);
  const inProgress = writing?.some((j) => j.state === "writing") ?? false;
  useEffect(() => {
    if (!inProgress) return;
    const t = setInterval(() => setTick((n) => n + 1), 5000);
    return () => clearInterval(t);
  }, [inProgress]);
  const retry = async (job: string, mode?: string) => {
    await room.run("retry-writing", { job, ...(mode && { mode }) });
    setTick((n) => n + 1);
  };
  const [busy, setBusy] = useState<string>();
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
      {writing !== undefined && writing.length > 0 && (
        <section aria-label="正在写的本" className="space-y-2 pb-4 text-sm">
          <h2 className="font-medium text-muted">正在写的本</h2>
          <ul className="space-y-2">
            {writing.map((j) => (
              <li key={j.id} className="rounded border border-line-subtle px-3 py-2">
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <span>{j.premise}</span>
                  <span className="text-subtle">
                    {j.systemLabel} · {j.mode === "full" ? "完整" : "快速"}
                  </span>
                </p>
                {j.state === "writing" ? (
                  <p className="text-muted">写本中{j.stage ? `：${j.stage}` : "…"}</p>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-danger">没写成：{j.reason}</p>
                    <button
                      onClick={() => void retry(j.id)}
                      className="rounded border border-line px-3 py-1 hover:bg-hover"
                    >
                      重新写
                    </button>
                    {j.mode === "full" && (
                      <button
                        onClick={() => void retry(j.id, "quick")}
                        className="rounded border border-line px-3 py-1 hover:bg-hover"
                      >
                        改用快速
                      </button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="border-t border-line-subtle py-4 text-sm">
        <h2 className="mb-2 font-medium text-muted">书架上没有想跑的？</h2>
        <a
          href="/write"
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
