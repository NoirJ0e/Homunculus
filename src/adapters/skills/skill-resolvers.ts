import { ruleSystem } from "../../rules/index.js";
import type { RuleSystem } from "../../domain/campaign.js";
import { findSkill, standardNames } from "../../domain/skills.js";
import type { SkillResolution, SkillResolverPort } from "../../ports/skill-resolver.js";

/** Exact spellings only (id / zh / en / listed variants); anything else is
 *  refused. The fallback when no judge is configured or the judge fails. */
export class ExactSkillResolver implements SkillResolverPort {
  async resolve(system: RuleSystem, text: string): Promise<SkillResolution> {
    const entry = findSkill(ruleSystem(system).checks.skills, text);
    return entry ? { ok: true, entry, via: "exact" } : { ok: false, candidates: [] };
  }
}

export interface JevSkillResolverOptions {
  readonly apiKey: string;
  /** Accept the top skill when its share of the non-"none" probability is at
   *  least this (default 0.7). */
  readonly threshold?: number;
  readonly model?: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  readonly onError?: (error: unknown) => void;
}

/**
 * Exact match first; otherwise ask TypeSafe Jev (a typed-decision model, via
 * OpenRouter's Decisions API) to pick the standard entry — one Choice question
 * over the system's vocabulary plus "none". Its top pick on bare GM wording is
 * reliably right (docs/research/2026-12-14-jev-skill-mapping.md), but over the
 * full ~66-entry list much of the doubt lands on "none" ("is 目击 even a check?")
 * — which `call_check` already settles. So: refuse if "none" holds the majority;
 * otherwise accept the top skill when its share of the NON-none probability
 * reaches the threshold (目击: 0.51 vs none 0.41 → share 0.86). Else refuse with
 * the top picks; if the call fails, behave like {@link ExactSkillResolver}.
 */
export class JevSkillResolver implements SkillResolverPort {
  private readonly exact = new ExactSkillResolver();

  constructor(private readonly opts: JevSkillResolverOptions) {}

  async resolve(system: RuleSystem, text: string): Promise<SkillResolution> {
    const exact = await this.exact.resolve(system, text);
    if (exact.ok || text.trim() === "") return exact;
    try {
      return await this.judge(system, text);
    } catch (e) {
      this.opts.onError?.(e);
      return { ok: false, candidates: [] };
    }
  }

  private async judge(system: RuleSystem, text: string): Promise<SkillResolution> {
    const entries = ruleSystem(system).checks.skills;
    const criteria: Record<string, string> = Object.fromEntries(
      entries.map((e) => [e.id, `${e.zh} ${e.en}`]),
    );
    criteria["none"] = "都不是 / 不是一项检定";
    const res = await (this.opts.fetch ?? fetch)("https://openrouter.ai/api/alpha/decisions", {
      method: "POST",
      headers: { authorization: `Bearer ${this.opts.apiKey}`, "content-type": "application/json" },
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 5000),
      body: JSON.stringify({
        model: this.opts.model ?? "typesafe/jev-1.14",
        state: [`跑团（${ruleSystem(system).label}）。主持人要求进行这一项检定：`, text],
        questions: {
          skill: {
            type: "choice",
            instructions: "这指的是哪一项标准检定？如果都不是，选 none。",
            criteria,
          },
        },
      }),
    });
    if (!res.ok) throw new Error(`Jev decisions HTTP ${res.status}`);
    const body = (await res.json()) as {
      answers?: {
        skill?: {
          choice?: string;
          confidence?: number;
          probabilities?: Record<string, number>;
        };
      };
    };
    const answer = body.answers?.skill;
    if (answer?.choice === undefined) throw new Error("Jev decisions: no skill answer");
    const byId = new Map(entries.map((e) => [e.id, e]));
    const probs = answer.probabilities ?? { [answer.choice]: answer.confidence ?? 0 };
    const none = probs["none"] ?? 0;
    const ranked = Object.entries(probs)
      .filter(([id]) => id !== "none" && byId.has(id))
      .sort((a, b) => b[1] - a[1]);
    const [top] = ranked;
    if (top && none < 0.5) {
      const share = top[1] / Math.max(1 - none, 1e-9);
      if (share >= (this.opts.threshold ?? 0.7)) {
        return { ok: true, entry: byId.get(top[0])!, via: "judge", confidence: share };
      }
    }
    const candidates = ranked
      .filter(([, p]) => p >= 0.05)
      .slice(0, 3)
      .flatMap(([id]) => byId.get(id) ?? []);
    return { ok: false, candidates };
  }
}

/** What a refused caller is told: what to do next, with the likely picks first
 *  and the system's standard names after (so a retry can only succeed). */
export function refusalText(system: RuleSystem, text: string, res: SkillResolution): string {
  if (res.ok) return "";
  const guesses =
    res.candidates.length > 0 ? `可能是：${res.candidates.map((e) => e.zh).join("、")}。` : "";
  return (
    `「${text}」不是本系统的标准检定项，未登记。${guesses}` +
    `请用标准名重新喊：${standardNames(ruleSystem(system).checks.skills)}。`
  );
}
