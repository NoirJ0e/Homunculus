import { useIsDesktop } from "../useIsDesktop.ts";
import type { Drafts } from "./types.ts";

type Snapshot = Drafts["chargen"];

/**
 * A card being built in stages (#84; any system's, #132): the page knows no
 * system — it renders the builder's snapshot. Its name and what it is; the
 * card so far (folded under the name on a phone, like the old draft); the
 * player's own buttons (rolled versions to pick from, the dice) stay out of
 * the fold — they are the decision the player is on.
 */
export function ChargenPanel({
  snap,
  onButton,
  submitLabel,
  onVerify,
  onClose,
}: {
  snap: Snapshot;
  submitLabel: string;
  /** A snapshot button was pressed: send its action / arg. */
  onButton: (action: string, arg?: string) => void;
  onVerify: () => void;
  onClose: () => void;
}) {
  const desktop = useIsDesktop();

  const choices = (snap.candidates.length > 0 ||
    snap.buttons.length > 0 ||
    snap.hints.length > 0) && (
    <div className="mt-2 space-y-1">
      {snap.candidates.length > 0 && (
        <ol aria-label="掷出的属性" className="space-y-1">
          {snap.candidates.map((c) => (
            <li key={c.label}>
              <div className="flex items-center gap-2">
                <span className="font-medium">{c.label}</span>
                {c.note && <span className="text-subtle">{c.note}</span>}
                <button
                  onClick={() => onButton(c.choose.action, c.choose.arg)}
                  disabled={c.choose.disabled}
                  className="ml-auto rounded border border-line px-2 py-0.5 hover:bg-hover disabled:opacity-40"
                >
                  {c.choose.label}
                </button>
              </div>
              <span className="text-muted">{c.summary}</span>
            </li>
          ))}
        </ol>
      )}
      {snap.buttons.map((b) => (
        <button
          key={`${b.action}:${b.arg ?? ""}`}
          onClick={() => onButton(b.action, b.arg)}
          disabled={b.disabled}
          className="mr-2 rounded bg-accent px-3 py-1 font-medium text-on-accent hover:bg-accent-hover disabled:opacity-40"
        >
          {b.label}
        </button>
      ))}
      {snap.hints.map((h) => (
        <p key={h} className="text-subtle">
          {h}
        </p>
      ))}
    </div>
  );

  const details = (
    <div className="space-y-1">
      {snap.sections.map((s) => (
        <div key={s.label} role="group" aria-label={s.label} className="space-y-0.5">
          {s.lines.map((line, i) => (
            <p key={i} className="text-muted">
              {line}
            </p>
          ))}
        </div>
      ))}
    </div>
  );

  const title = (
    <>
      <strong className="text-base text-human">{snap.title}</strong>
      {snap.headline && <span className="text-subtle">{snap.headline}</span>}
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
      {choices}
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
