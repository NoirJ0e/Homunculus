import { useEffect, useState } from "react";
import { useList } from "./useList.ts";
import { LOBBY, type ShelfBookView, type WritingJobView } from "../../src/adapters/web/protocol.ts";
import { Header } from "./room/Header.tsx";
import { HouseRulePicker, useApplicableRules } from "./HouseRulePicker.tsx";
import { recommendedChoice } from "./recommendedRules.ts";
import { useRoom } from "./room/useRoom.ts";
import { ThemeToggle } from "./ThemeToggle.tsx";

/**
 * 「开一场新团」(ADR-0020 #136): the books on your shelf — public ones and
 * your own — and 「用这本开团」. The book decides the rule system; the new
 * campaign keeps the version shown. Or write one of your own first (#137):
 * books being written show here too, and a failed one can be retried.
 * ADR-0022 #147 — when there are 村规 for the book's system, 「用这本开团」
 * first unfolds them to tick, then 「开团」. #148 — the ones the book
 * recommends show under it, and come ticked (the player can untick them).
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
  const rules = useApplicableRules(undefined, room.online);
  const forBook = (b: ShelfBookView) =>
    (rules ?? []).filter((r) => r.systems.some((s) => s.id === b.system));
  const [picking, setPicking] = useState<string>();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string>();
  const open = async (b: ShelfBookView, houseRules: readonly string[] = []) => {
    setBusy(b.id);
    await room.run("open-campaign", {
      book: b.id,
      version: String(b.version),
      ...(houseRules.length > 0 && { houseRules: houseRules.join(",") }),
    });
    setBusy(undefined);
  };
  const start = (b: ShelfBookView) => {
    if (forBook(b).length === 0) return void open(b);
    setChosen(recommendedChoice(b.houseRules, forBook(b)));
    setPicking(b.id);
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
                  {b.houseRules.length > 0 && (
                    <p className="text-subtle">
                      推荐村规：{b.houseRules.map((r) => `「${r.label}」`).join("")}
                    </p>
                  )}
                </div>
                {picking === b.id ? (
                  <div
                    role="group"
                    aria-label={`用《${b.title}》开团`}
                    className="w-full space-y-2 border-t border-line-subtle pt-2"
                  >
                    <HouseRulePicker
                      rules={forBook(b)}
                      chosen={chosen}
                      onChange={setChosen}
                      recommended={new Set(b.houseRules.map((r) => r.id))}
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        disabled={busy !== undefined}
                        onClick={() => void open(b, [...chosen])}
                        className="rounded bg-accent px-3 py-1 font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50"
                      >
                        开团
                      </button>
                      <button
                        onClick={() => setPicking(undefined)}
                        className="rounded border border-line px-3 py-1 hover:bg-hover"
                      >
                        取消
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    disabled={busy !== undefined}
                    onClick={() => start(b)}
                    className="shrink-0 rounded bg-accent px-3 py-1 font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50"
                  >
                    用这本开团
                  </button>
                )}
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
