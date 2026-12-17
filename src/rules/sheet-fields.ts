/**
 * sheet-fields.ts — the small readers every system's `sheet.normalize` uses to
 * take a card off disk (#131): keep a field only if it has the right type, so
 * an old or hand-edited card reads back as a well-formed sheet.
 */

/** The value as a plain object, else `undefined`. */
export function asObject(raw: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : undefined;
}

export const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

export const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

/** `{ 名: 数 }`, dropping any entry that isn't a number. */
export function numbers(v: unknown): Record<string, number> | undefined {
  const o = asObject(v);
  if (o === undefined) return undefined;
  return Object.fromEntries(
    Object.entries(o).filter((e): e is [string, number] => num(e[1]) !== undefined),
  );
}

export function strings(v: unknown): string[] | undefined {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : undefined;
}

/** `力量 50、体质 55` — a name → value record as one display string. */
export const pairs = (r: Readonly<Record<string, number>> = {}): string =>
  Object.entries(r)
    .map(([k, v]) => `${k} ${v}`)
    .join("、");
