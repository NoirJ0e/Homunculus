import { useIsDesktop } from "../useIsDesktop.ts";
import type { Drafts } from "./types.ts";

type Snapshot = NonNullable<Drafts["chargen"]>;
type Chars = Snapshot["rolls"][number];

const CHAR_ORDER = ["力量", "体质", "体型", "敏捷", "外貌", "智力", "意志", "教育"] as const;
const total = (c: Chars) => CHAR_ORDER.reduce((a, k) => a + c[k], 0);

/** One characteristic set as compact "力量 55 · 体质 60 …". */
function CharLine({ chars }: { chars: Chars }) {
  return (
    <span className="text-muted">{CHAR_ORDER.map((k) => `${k} ${chars[k]}`).join(" · ")}</span>
  );
}

/**
 * A CoC7 card built in stages (#84): who the investigator is, the player's own
 * characteristic dice (「掷属性」 up to 3 times, then 「选第 N 版」), and the
 * numbers so far. The dice stay out of the phone fold — they are the decision
 * the player is on; persona and numbers fold under the name like the old draft.
 */
export function ChargenPanel({
  snap,
  onRoll,
  onChoose,
  submitLabel,
  onVerify,
  onClose,
}: {
  snap: Snapshot;
  submitLabel: string;
  onRoll: () => void;
  onChoose: (version: number) => void;
  onVerify: () => void;
  onClose: () => void;
}) {
  const desktop = useIsDesktop();
  const { persona, characteristics: chars } = snap;
  const choosing = !chars && snap.path !== "assign";

  const dice = choosing && (
    <div className="mt-2 space-y-1">
      {snap.rolls.length > 0 && (
        <ol aria-label="掷出的属性" className="space-y-1">
          {snap.rolls.map((r, i) => (
            <li key={i}>
              <div className="flex items-center gap-2">
                <span className="font-medium">第 {i + 1} 版</span>
                <span className="text-subtle">总和 {total(r)}</span>
                <button
                  onClick={() => onChoose(i + 1)}
                  className="ml-auto rounded border border-line px-2 py-0.5 hover:bg-hover"
                >
                  选第 {i + 1} 版
                </button>
              </div>
              <CharLine chars={r} />
            </li>
          ))}
        </ol>
      )}
      {snap.rollsLeft > 0 && (
        <button
          onClick={onRoll}
          className="rounded bg-accent px-3 py-1 font-medium text-on-accent hover:bg-accent-hover"
        >
          掷属性（还剩 {snap.rollsLeft} 次）
        </button>
      )}
      {snap.rolls.length === 0 && (
        <p className="text-subtle">不想掷骰的话，可以让向导帮你手动分配属性（总和 460）。</p>
      )}
    </div>
  );

  const details = (
    <div className="space-y-1">
      {persona ? (
        <>
          <p className="text-muted">{persona.background}</p>
          <p className="text-muted">性格：{persona.temperament}</p>
          <p className="text-muted">目标：{persona.goals.join("；")}</p>
          <p className="text-muted">说话：{persona.voice}</p>
        </>
      ) : (
        <p className="text-subtle">人设还没定——和向导聊聊这个人是谁。</p>
      )}
      {chars && (
        <>
          <p>
            <CharLine chars={chars} />
          </p>
          <p className="text-muted">
            幸运 {snap.luck} · 理智 {snap.sanity}
            {snap.budgets &&
              ` · 职业点 ${snap.budgets.occupation} · 兴趣点 ${snap.budgets.interest}`}
          </p>
        </>
      )}
      {snap.skills && Object.keys(snap.skills).length > 0 && (
        <p className="text-subtle">
          {Object.entries(snap.skills)
            .map(([k, v]) => `${k} ${v}`)
            .join(" · ")}
        </p>
      )}
    </div>
  );

  const title = (
    <>
      <strong className="text-base text-human">{persona?.name ?? "未命名调查员"}</strong>
      {snap.occupation && <span className="text-subtle">{snap.occupation}</span>}
    </>
  );

  return (
    <section aria-label="角色卡草稿" className="border-b border-line-subtle py-3 text-sm">
      {desktop ? (
        <>
          <p className="flex flex-wrap items-center gap-2">{title}</p>
          <div className="mt-1">{details}</div>
        </>
      ) : (
        <details>
          <summary className="flex cursor-pointer flex-wrap items-center gap-2">
            {title}
            <span className="text-subtle">展开草稿</span>
          </summary>
          <div className="mt-1">{details}</div>
        </details>
      )}
      {dice}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          onClick={onVerify}
          disabled={snap.missing.length > 0}
          className="rounded bg-info px-3 py-1 font-medium text-on-info hover:bg-info/85 disabled:opacity-40"
        >
          {submitLabel}
        </button>
        <button onClick={onClose} className="rounded border border-line px-3 py-1 hover:bg-hover">
          关闭
        </button>
        {snap.missing.length > 0 && (
          <span className="text-subtle">还差：{snap.missing.join("、")}</span>
        )}
      </div>
    </section>
  );
}
