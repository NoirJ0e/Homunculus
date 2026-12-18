import type { HouseRuleView } from "../../src/adapters/web/protocol.ts";
import { useList } from "./useList.ts";

/** The 村规 a campaign of `system` may enable (ADR-0022 #147): the ones the
 *  player can see that apply to it. The server checks again on enabling. */
export function useApplicableRules(
  system: string | undefined,
  online: boolean,
): readonly HouseRuleView[] | undefined {
  const rules = useList<HouseRuleView>("/api/house-rules", online);
  return system === undefined
    ? rules
    : rules?.filter((r) => r.systems.some((s) => s.id === system));
}

/**
 * Tick the 村规 to enable (ADR-0022 #147) — on the shelf when opening a
 * campaign, and on the table panel before 开场. A rule enabled is copied at
 * the version shown; later edits to it don't reach the campaign. #148 — the
 * ones the book recommends come ticked (see recommendedChoice) and marked.
 */
export function HouseRulePicker({
  rules,
  chosen,
  onChange,
  legend = "启用村规（可不选）",
  recommended,
}: {
  rules: readonly HouseRuleView[];
  chosen: ReadonlySet<string>;
  onChange: (next: ReadonlySet<string>) => void;
  legend?: string;
  /** #148 — the ones the book recommends (marked 「书推荐」). */
  recommended?: ReadonlySet<string>;
}) {
  const toggle = (id: string) => {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    onChange(next);
  };
  return (
    <fieldset className="min-w-0 space-y-1">
      <legend className="text-muted">{legend}</legend>
      {rules.length === 0 ? (
        <p className="text-subtle">
          没有适用的村规。
          <a href="/rules" className="text-accent-text underline">
            写一条
          </a>
        </p>
      ) : (
        rules.map((r) => (
          <label
            key={r.id}
            title={r.text.dm}
            className="flex cursor-pointer items-center gap-2 rounded px-1 hover:bg-hover"
          >
            <input
              type="checkbox"
              checked={chosen.has(r.id)}
              onChange={() => toggle(r.id)}
              className="shrink-0"
            />
            <span className="min-w-0 break-all">
              {r.label}
              <span className="ml-1 text-subtle">
                v{r.version} · {r.mechanical ? "内置" : r.mine ? "我的" : "公共"}
                {recommended?.has(r.id) && " · 书推荐"}
              </span>
            </span>
          </label>
        ))
      )}
    </fieldset>
  );
}
