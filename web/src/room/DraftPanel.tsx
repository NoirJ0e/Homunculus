import { useIsDesktop } from "../useIsDesktop.ts";
import type { Drafts } from "./types.ts";

/** The card room's live PENDING draft + the 审卡 / leave controls. On a phone
 *  the draft's details fold under its name so the chat keeps the screen (#78);
 *  the controls stay visible either way. */
export function DraftPanel({
  drafts,
  onVerify,
  onClose,
}: {
  drafts: Drafts | undefined;
  onVerify: () => void;
  onClose: () => void;
}) {
  const desktop = useIsDesktop();
  const persona = drafts?.soul?.personaCore;
  const sheet = drafts?.sheet;
  const coc = sheet?.system === "coc7" ? sheet : undefined;
  const dnd = sheet?.system === "dnd5e" ? sheet : undefined;
  const stats = { ...sheet?.attributes, ...coc?.skills };
  const facts = [
    coc?.occupation,
    dnd?.race,
    dnd?.characterClass,
    dnd?.level !== undefined ? `${dnd.level} 级` : undefined,
  ].filter(Boolean);
  const name = persona && <strong className="text-base text-human">{persona.name}</strong>;
  const details = persona && (
    <>
      <p>
        {desktop && name}
        <span className={desktop ? "ml-2 text-muted" : "text-muted"}>{persona.temperament}</span>
        {facts.length > 0 && <span className="ml-2 text-subtle">{facts.join(" · ")}</span>}
      </p>
      {persona.goals.length > 0 && <p className="text-muted">目标：{persona.goals.join("；")}</p>}
      {dnd?.proficiencies && dnd.proficiencies.length > 0 && (
        <p className="text-muted">熟练：{dnd.proficiencies.join("、")}</p>
      )}
      {Object.keys(stats).length > 0 && (
        <p className="text-subtle">
          {Object.entries(stats)
            .map(([k, v]) => `${k} ${v}`)
            .join(" · ")}
        </p>
      )}
    </>
  );
  return (
    <section aria-label="角色卡草稿" className="border-b border-line-subtle py-3 text-sm">
      {!persona ? (
        <p className="text-subtle">还没有草稿——和开卡向导聊定人设后，它会出现在这里。</p>
      ) : desktop ? (
        <div className="space-y-1">{details}</div>
      ) : (
        <details>
          <summary className="flex cursor-pointer items-center gap-2">
            {name}
            <span className="text-subtle">展开草稿</span>
          </summary>
          <div className="mt-1 space-y-1">{details}</div>
        </details>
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
