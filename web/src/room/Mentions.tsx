/** `@` completion: while the draft ends in "@…", offer the matching AI teammates.
 *  The engine reads a mention by the teammate's name in the prose (#57). */
export function Mentions({
  draft,
  names,
  onPick,
}: {
  draft: string;
  names: readonly string[];
  onPick: (name: string) => void;
}) {
  const typed = /@([^\s@]*)$/.exec(draft)?.[1];
  if (typed === undefined) return null;
  const hits = names.filter((n) => n.startsWith(typed));
  if (hits.length === 0) return null;
  return (
    <ul aria-label="提及" className="flex flex-wrap gap-2 pt-2 text-sm">
      {hits.map((n) => (
        <li key={n}>
          <button
            type="button"
            onClick={() => onPick(n)}
            className="rounded border border-ai/60 px-2 py-1 text-ai hover:bg-ai/10"
          >
            @{n}
          </button>
        </li>
      ))}
    </ul>
  );
}
