import { useEffect, useState } from "react";
import type { ScenarioView } from "../../src/adapters/web/protocol.ts";
import type { Clue } from "../../src/domain/scenario.ts";
import { Header } from "./room/Header.tsx";
import { ThemeToggle } from "./ThemeToggle.tsx";

const VECTOR: Record<Clue["vector"], string> = {
  document: "文献",
  social: "社交",
  trace: "痕迹",
  proactive: "主动",
};

/**
 * #100 — the whole scenario for an owner who chose spoilers: the truth, the
 * situation map (each conclusion with the clues that support it, each node
 * with what it carries and where it leads), clocks, proactive nodes, endings,
 * the table's hooks — with the ledger laid over it (what's been found, what
 * was lost). Blindbox owners get a 403 and see why.
 */
export function ScenarioPage({ campaign }: { campaign: string }) {
  const [view, setView] = useState<ScenarioView | "blind" | "none">();
  useEffect(() => {
    void fetch(`/api/campaigns/${encodeURIComponent(campaign)}/scenario`).then(async (r) =>
      setView(r.ok ? ((await r.json()) as ScenarioView) : r.status === 403 ? "blind" : "none"),
    );
  }, [campaign]);

  return (
    <div className="mx-auto max-w-3xl px-4 pb-10">
      <Header campaign={campaign} scene="团本" online actions={<ThemeToggle />} />
      {view === undefined ? (
        <p className="py-4 text-subtle">读取中…</p>
      ) : view === "blind" ? (
        <p className="py-4 text-muted">
          这个团没有选剧透：团本只有 DM 看得到，你和队友一起当玩家。
        </p>
      ) : view === "none" ? (
        <p className="py-4 text-muted">这个团还没有团本。</p>
      ) : (
        <>
          <Map view={view} />
          {view.report && <Report report={view.report} />}
        </>
      )}
    </div>
  );
}

/** #121 — what full prep found along the way: the review the reviser and the
 *  editor worked from, how long each step took, and what went off plan. */
function Report({ report }: { report: NonNullable<ScenarioView["report"]> }) {
  const block = (title: string, text?: string) =>
    text?.trim() ? (
      <details className="mt-2">
        <summary className="cursor-pointer text-muted">{title}</summary>
        <pre className="mt-1 whitespace-pre-wrap font-sans text-sm text-muted">{text.trim()}</pre>
      </details>
    ) : null;
  const total = report.stages.reduce((n, x) => n + x.seconds, 0);
  return (
    <section aria-label="备团报告" className="mt-6 border-t border-line-subtle pt-4">
      <h3 className="font-semibold">备团报告</h3>
      <p className="text-sm text-muted">
        共 {Math.round(total / 60)} 分钟：
        {report.stages.map((x) => `${x.label} ${Math.round(x.seconds / 60)} 分`).join(" · ")}
      </p>
      {report.notes.length > 0 && (
        <ul aria-label="意外" className="mt-2 list-disc pl-5 text-sm text-warning">
          {report.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      {block("真相评审", report.truthVerdict)}
      {block("刁民红队与人物自演的清单", report.review)}
      {block("一致性校对", report.audit)}
    </section>
  );
}

function Map({ view: { scenario: s, ledger } }: { view: ScenarioView }) {
  const found = new Set(ledger.discovered);
  const lost = new Set(ledger.lost ?? []);
  const name = (id: string) =>
    s.npcs.find((n) => n.id === id)?.name ?? s.locations.find((l) => l.id === id)?.name ?? id;
  const node = (id: string) => (
    <span className={lost.has(id) ? "text-subtle line-through" : "text-fg"}>{name(id)}</span>
  );
  const clueChip = (c: Clue) => (
    <li key={c.id} className={found.has(c.id) ? "text-success" : ""}>
      <span className="text-subtle">
        [{VECTOR[c.vector]}
        {c.tier === "bonus" ? "·附加" : ""}
        {c.check ? `·${c.check}` : ""}]
      </span>{" "}
      {c.text}
      {found.has(c.id) && " ✓"}
      <div className="text-xs text-subtle">
        在{" "}
        {c.carriers.map((k, i) => (
          <span key={k}>
            {i > 0 && "、"}
            {node(k)}
          </span>
        ))}
        {c.leadsTo.length > 0 && (
          <>
            {" "}
            → 通向{" "}
            {c.leadsTo.map((k, i) => (
              <span key={k}>
                {i > 0 && "、"}
                {node(k)}
              </span>
            ))}
          </>
        )}
      </div>
    </li>
  );

  return (
    <div className="space-y-6 py-4 text-sm">
      <section>
        <h2 className="text-lg font-semibold">《{s.title}》</h2>
        <p className="text-muted">{s.tone}</p>
        <p className="mt-2">{s.public.hook}</p>
      </section>

      <section aria-label="真相">
        <h3 className="font-semibold">真相</h3>
        <p className="text-muted">{s.truth.summary}</p>
        <ul className="mt-1 list-disc pl-5 text-muted">
          {s.truth.facts.map((f) => (
            <li key={f.id}>{f.text}</li>
          ))}
        </ul>
      </section>

      <section aria-label="局面图">
        <h3 className="font-semibold">局面图：结论与支撑它的线索</h3>
        {s.revelations.map((r) => {
          const own = s.clues.filter((c) => c.revelation === r.id);
          return (
            <div key={r.id} className="mt-3 rounded border border-line-subtle p-3">
              <p className="font-medium">
                {r.core ? "核心" : "可选"}结论：{r.text}
                <span className="ml-2 text-subtle">
                  已发现 {own.filter((c) => found.has(c.id)).length}/{own.length}
                </span>
              </p>
              <ul className="mt-1 space-y-1">{own.map(clueChip)}</ul>
            </div>
          );
        })}
      </section>

      <section aria-label="人物">
        <h3 className="font-semibold">人物</h3>
        {s.npcs.map((n) => (
          <div key={n.id} className="mt-2">
            <p className={lost.has(n.id) ? "text-subtle line-through" : "font-medium"}>{n.name}</p>
            <p className="text-muted">
              动机：{n.motive}　秘密：{n.secret}
            </p>
            {n.lies.map((l, i) => (
              <p key={i} className="text-muted">
                谎言：{l.why}
              </p>
            ))}
            <p className="text-xs text-subtle">死后：{n.onDeath.remains}</p>
          </div>
        ))}
      </section>

      <section aria-label="地点">
        <h3 className="font-semibold">地点</h3>
        {s.locations.map((l) => (
          <div key={l.id} className="mt-2">
            <p className={lost.has(l.id) ? "text-subtle line-through" : "font-medium"}>{l.name}</p>
            <p className="text-muted">{l.description}</p>
            {(s.horror ?? [])
              .filter((h) => h.at === l.id)
              .map((h) => (
                <p key={h.id} className="text-danger">
                  恐怖时刻：{h.text}
                </p>
              ))}
          </div>
        ))}
      </section>

      <section aria-label="时钟">
        <h3 className="font-semibold">时钟</h3>
        {s.clocks.map((c) => {
          const fired = ledger.clocks?.[c.id] ?? 0;
          return (
            <ol key={c.id} className="mt-2 list-decimal pl-5">
              <p className="-ml-5 font-medium">{c.name}</p>
              {c.segments.map((g, i) => (
                <li key={i} className={i < fired ? "text-warning" : "text-muted"}>
                  {g.text}——{g.consequence}
                </li>
              ))}
            </ol>
          );
        })}
      </section>

      <section aria-label="主动节点">
        <h3 className="font-semibold">主动节点</h3>
        <ul className="list-disc pl-5 text-muted">
          {s.proactive.map((p) => (
            <li
              key={p.id}
              className={(ledger.triggered ?? []).includes(p.id) ? "text-warning" : ""}
            >
              {p.when} → {p.who}
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="结局">
        <h3 className="font-semibold">结局</h3>
        <ul className="list-disc pl-5 text-muted">
          {s.endings.map((e) => (
            <li key={e.id} className={ledger.ending === e.id ? "font-medium text-fg" : ""}>
              {e.bad ? "（坏）" : ""}
              {e.text}
              {ledger.ending === e.id && " ← 已达成"}
            </li>
          ))}
        </ul>
      </section>

      {(s.hooks ?? []).length > 0 && (
        <section aria-label="钩子">
          <h3 className="font-semibold">这桌的钩子</h3>
          <ul className="list-disc pl-5 text-muted">
            {(s.hooks ?? []).map((h) => (
              <li key={h.id}>
                {h.name}：{h.text}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
