/**
 * skills.ts — what a STANDARD check vocabulary entry is (#81), and finding one.
 * Each rule system's list is its own (`ruleSystem(id).checks.skills`,
 * src/rules/<id>/skills.ts, ADR-0019 #133); these helpers work on any list.
 *
 * A check names one of these entries. `id` is the stable key (CoC: snake_case
 * English; D&D5e: the conventional 3-letter skill keys); `zh` is the canonical
 * Chinese name — what sheets are keyed by, what the engine records and players
 * see; `names` are other spellings a sheet or a GM may use for the same thing
 * (sheet variants, abbreviations), matched exactly — never a fuzzy synonym list:
 * meaning-level mapping ("目击" → 侦查) is the judge's job (SkillResolverPort).
 *
 * `base` (CoC7) is the rulebook base value used when a sheet does not list the
 * skill — an unlisted skill is a beginner's roll, never an automatic 0.
 */
export type SkillKind = "skill" | "characteristic" | "sanity" | "luck";

export interface SkillEntry {
  readonly id: string;
  readonly zh: string;
  readonly en: string;
  readonly kind: SkillKind;
  /** Other exact spellings (sheet variants, abbreviations). */
  readonly names?: readonly string[];
  /** CoC7 base value: a number, or derived from the sheet's characteristics. */
  readonly base?: number | ((attributes: Readonly<Record<string, number>>) => number);
}

/** A skill entry (the systems' tables are written with these). */
export const skill = (
  id: string,
  zh: string,
  en: string,
  base: SkillEntry["base"],
  names?: readonly string[],
): SkillEntry => ({
  id,
  zh,
  en,
  kind: "skill",
  ...(base !== undefined && { base }),
  ...(names && { names }),
});

/** A characteristic / ability entry. */
export const characteristic = (
  id: string,
  zh: string,
  en: string,
  names?: readonly string[],
): SkillEntry => ({ id, zh, en, kind: "characteristic", ...(names && { names }) });

/** Comparison form: NFKC (full-width → ASCII), case-folded, spaces dropped, and
 *  a trailing 检定/判定/check/roll (or leading roll) removed. */
export function normalizeSkillText(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/^roll/, "")
    .replace(/(检定|判定|check|roll)$/, "");
}

function namesOf(entry: SkillEntry): string[] {
  return [entry.id, entry.zh, entry.en, ...(entry.names ?? [])];
}

/** The entry of `entries` this text names exactly (id / zh / en / a listed
 *  spelling). */
export function findSkill(entries: readonly SkillEntry[], text: string): SkillEntry | undefined {
  const want = normalizeSkillText(text);
  if (want === "") return undefined;
  return entries.find((e) => namesOf(e).some((n) => normalizeSkillText(n) === want));
}

/** The value a sheet record holds under any of the entry's spellings (a sheet
 *  may say 图书馆 for 图书馆使用, or STR for 力量). */
export function recordValue(
  entry: SkillEntry,
  record: Readonly<Record<string, number>> | undefined,
): number | undefined {
  if (record === undefined) return undefined;
  const wanted = new Set(namesOf(entry).map(normalizeSkillText));
  for (const [k, v] of Object.entries(record)) if (wanted.has(normalizeSkillText(k))) return v;
  return undefined;
}

/** A short list of the standard names, for the DM's tool description and for a
 *  rejected call. */
export function standardNames(entries: readonly SkillEntry[]): string {
  return entries.map((e) => e.zh).join("、");
}
