import type { RecollectionEntry } from "../../domain/recollection.js";
import type { DreamInput, Dreamer } from "../../ports/dreamer.js";
import type { PersonaChangeProposal } from "../../engine/reflection.js";
import { runOnce, type RunOnceOptions, type RunOnceResult } from "./run-query.js";

/**
 * dream-agent.ts — the production {@link Dreamer} (ADR-0023 #152): one call, no
 * tools, in the character's own voice. It is given who they are, what they
 * remembered and what they witnessed since — nothing else exists for it, so
 * what they were told stays what they believe.
 */

/** How many entries a recollection holds at most (the prompt asks for it). */
export const RECOLLECTION_LIMIT = 30;

export interface DreamRequest {
  readonly system: string;
  readonly prompt: string;
}

export function buildDreamRequest(input: DreamInput): DreamRequest {
  const who =
    input.kind === "investigator"
      ? "你是跑团桌上的一名调查员，和队友一起行动。"
      : "你是一个故事里的人物，有自己想要的、怕的、藏着的。";
  const core = input.core;
  const now = core
    ? [
        "",
        "## 你现在是什么样的人",
        `性格：${core.temperament}`,
        ...(core.goals.length > 0 ? [`目标：${core.goals.join("；")}`] : []),
        ...(Object.keys(core.relationships).length > 0
          ? [
              `和别人的关系：${Object.entries(core.relationships)
                .map(([who, how]) => `${who}：${how}`)
                .join("；")}`,
            ]
          : []),
      ]
    : [];
  const changes = core
    ? [
        "",
        "## 你会不会因此改变",
        "经历真的改变了你，才写 changes；大多数时候不用写，或者写空数组。",
        "- relationship：你和某人的关系变了（subject 写他的名字，to 写现在的关系）。",
        "- goal：你有了新的目标。",
        "- temperament：你的性格变了——性格要好几件事才改得动，至少引用两件不同的事。",
        "- 每条都要引用让你改变的那几句的编号。",
      ]
    : [];
  const system = [
    `你是「${input.name}」。${who}`,
    "",
    "## 你的身份",
    input.persona,
    ...now,
    "",
    "## 你现在在做什么",
    "一天过去了，你在整理自己的记忆——像睡前回想、像做梦。把你经历的事记成你自己的回忆。",
    "",
    "## 规矩",
    "- 下面「新经历」里的每一句，都是你在场时亲眼看到、亲耳听到的。你只记得这些，加上你原来就记得的。",
    "- 用第一人称，用你自己的性格和眼光去理解：你的好恶、偏见、猜疑都可以带进去。",
    "- 别人告诉你的事，记成「信念」，写明是谁说的、你信几分。你自己推断出来的，也记成信念，来源写「我自己猜的」。",
    "- 你不知道真相。不要替任何人澄清、不要纠正你没有亲眼证据去纠正的说法。",
    "- 和旧回忆合并成一份新的：还要紧的留着；琐碎的合并、写短；和人的关系是怎么来的（救过你的命、结下的梁子、许下的承诺）一定留着。",
    `- 一共不超过 ${RECOLLECTION_LIMIT} 条，每条一两句。`,
    ...(input.ending
      ? [
          "- 这一团结束了。把整团压成「往团」的记忆：用很少几条说清这是一件什么事、怎么收场的；再记下和每个人的关系是怎么来的。细节可以忘，关系和要紧的事不能忘。",
        ]
      : []),
    "- 每条都要引用它来自哪几句：写那几句的编号（#后面的数字）。旧回忆的条目保留它原来的编号。没有出处的不要写。",
    "",
    ...changes,
    "",
    "## 只输出 JSON，不要别的文字",
    core
      ? '{"entries":[{"kind":"memory","text":"……","cites":[3,4]},{"kind":"belief","text":"……","cites":[5],"source":"阿彩说的","confidence":"七成"}],"changes":[{"kind":"relationship","subject":"赵铁","to":"……","cites":[4]}]}'
      : '{"entries":[{"kind":"memory","text":"……","cites":[3,4]},{"kind":"belief","text":"……","cites":[5],"source":"阿彩说的","confidence":"七成"}]}',
    "kind 只能是 memory（发生了什么）或 belief（你认为是真的）。",
  ].join("\n");

  const previous =
    input.previous.length > 0
      ? input.previous.map((e) => `- ${JSON.stringify(e)}`).join("\n")
      : "（还没有。）";
  const lines: string[] = [];
  let present = "";
  for (const l of input.lines) {
    const here = l.present.join("、");
    if (here !== present) {
      lines.push(`（此时在场：${here}）`);
      present = here;
    }
    lines.push(`#${l.seq} ${l.speaker}：${l.prose}`);
  }
  const prompt = [
    "## 旧回忆",
    previous,
    "",
    "## 新经历",
    lines.join("\n"),
    "",
    "写出你新的完整回忆。",
  ].join("\n");
  return { system, prompt };
}

/** The entries a dream wrote; malformed ones are dropped. Throws when there
 *  is no JSON at all. */
export function parseDream(text: string): RecollectionEntry[] {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("梦没有写出 JSON");
  const raw = (JSON.parse(text.slice(start, end + 1)) as { entries?: unknown }).entries;
  if (!Array.isArray(raw)) throw new Error("梦的 JSON 里没有 entries");
  const out: RecollectionEntry[] = [];
  for (const e of raw as Record<string, unknown>[]) {
    if (e === null || typeof e !== "object") continue;
    const kind = e.kind === "belief" ? "belief" : e.kind === "memory" ? "memory" : undefined;
    const cites = Array.isArray(e.cites) ? e.cites.filter((c) => Number.isInteger(c)) : [];
    if (kind === undefined || typeof e.text !== "string") continue;
    out.push({
      kind,
      text: e.text,
      cites: cites as number[],
      ...(typeof e.source === "string" && e.source.length > 0 && { source: e.source }),
      ...(typeof e.confidence === "string" &&
        e.confidence.length > 0 && { confidence: e.confidence }),
    });
  }
  return out;
}

/** #156 — the persona changes a dream proposed; malformed ones are dropped. */
export function parseDreamChanges(text: string): PersonaChangeProposal[] {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  const raw = (JSON.parse(text.slice(start, end + 1)) as { changes?: unknown }).changes;
  if (!Array.isArray(raw)) return [];
  const out: PersonaChangeProposal[] = [];
  for (const c of raw as Record<string, unknown>[]) {
    if (c === null || typeof c !== "object") continue;
    const kind =
      c.kind === "temperament" || c.kind === "relationship" || c.kind === "goal"
        ? c.kind
        : undefined;
    if (kind === undefined || typeof c.to !== "string" || c.to.length === 0) continue;
    if (kind === "relationship" && (typeof c.subject !== "string" || c.subject.length === 0))
      continue;
    const cites = Array.isArray(c.cites) ? c.cites.filter((x) => Number.isInteger(x)) : [];
    out.push({
      kind,
      ...(kind === "relationship" && { subject: c.subject as string }),
      to: c.to,
      citedEvents: cites as number[],
    });
  }
  return out;
}

/** The dreamer on the Agent SDK. `run` is injectable for tests. */
export function agentDreamer(
  opts: { readonly timeoutMs?: number; readonly onMessage?: (m: unknown) => void } = {},
  run: (o: RunOnceOptions) => Promise<RunOnceResult> = runOnce,
): Dreamer {
  return {
    async dream(input) {
      const req = buildDreamRequest(input);
      const r = await run({
        systemPrompt: req.system,
        prompt: req.prompt,
        maxTurns: 1,
        ...(opts.timeoutMs !== undefined && { timeoutMs: opts.timeoutMs }),
        ...(opts.onMessage !== undefined && { onMessage: opts.onMessage }),
      });
      if (r.aborted) throw new Error("做梦超时");
      return { entries: parseDream(r.text), changes: parseDreamChanges(r.text) };
    },
  };
}
