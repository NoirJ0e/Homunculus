import type { Drafts } from "./types.ts";

/** The card room's live PENDING draft + the 审卡 / leave controls. */
export function DraftPanel({
  drafts,
  onVerify,
  onClose,
}: {
  drafts: Drafts | undefined;
  onVerify: () => void;
  onClose: () => void;
}) {
  const persona = drafts?.soul?.personaCore;
  const sheet = drafts?.sheet;
  const stats = { ...sheet?.attributes, ...sheet?.skills };
  const facts = [
    sheet?.occupation,
    sheet?.race,
    sheet?.characterClass,
    sheet?.level !== undefined ? `${sheet.level} 级` : undefined,
  ].filter(Boolean);
  return (
    <section aria-label="角色卡草稿" className="border-b border-line-subtle py-3 text-sm">
      {persona ? (
        <div className="space-y-1">
          <p>
            <strong className="text-base text-human">{persona.name}</strong>
            <span className="ml-2 text-muted">{persona.temperament}</span>
            {facts.length > 0 && <span className="ml-2 text-subtle">{facts.join(" · ")}</span>}
          </p>
          {persona.goals.length > 0 && (
            <p className="text-muted">目标：{persona.goals.join("；")}</p>
          )}
          {sheet?.proficiencies && sheet.proficiencies.length > 0 && (
            <p className="text-muted">熟练：{sheet.proficiencies.join("、")}</p>
          )}
          {Object.keys(stats).length > 0 && (
            <p className="text-subtle">
              {Object.entries(stats)
                .map(([k, v]) => `${k} ${v}`)
                .join(" · ")}
            </p>
          )}
        </div>
      ) : (
        <p className="text-subtle">还没有草稿——和开卡向导聊定人设后，它会出现在这里。</p>
      )}
      <div className="mt-2 flex gap-2">
        <button
          onClick={onVerify}
          disabled={!persona}
          className="rounded bg-info px-3 py-1 font-medium text-on-info hover:bg-info/85 disabled:opacity-40"
        >
          提交审卡
        </button>
        <button onClick={onClose} className="rounded border border-line px-3 py-1 hover:bg-hover">
          关闭
        </button>
      </div>
    </section>
  );
}
