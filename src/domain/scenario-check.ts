import {
  mustBeKey,
  type Clue,
  type OnLost,
  type Scenario,
  type SystemSectionName,
} from "./scenario.js";

/**
 * scenario-check.ts — what the engine verifies about a scenario before anyone
 * plays it (ADR-0017). Each rule is a property that keeps the game alive when
 * players go off-script; each violation carries a plain reason the prep agent
 * can act on.
 *
 *   ref            every id referenced exists
 *   three-clues    each core conclusion: ≥3 un-gated clues, ≥2 carriers, ≥2 kinds
 *   single-point   lose any one NPC or location (its clues moved as written):
 *                  every core conclusion is still reachable; and something
 *                  is left of it to find
 *   npc            every NPC knows something; every lie can be exposed
 *   clock          there is a clock; every step has a consequence; every
 *                  clock ends in a doom
 *   proactive      every core conclusion has a proactive node that brings a clue
 *   grounded       every clue and conclusion rests on facts of the truth
 *   core-no-check  a core clue is never behind a roll
 *   reachable      investigating from the opening reaches every core conclusion
 *                  and some ending that is not a doom
 *   system         the sections only this book's rule system has are written
 *                  (#134: CoC's 恐怖时刻)
 *
 * "Reachable" is about investigating: following clues from the opening nodes.
 * Proactive nodes and clocks don't count there — they are the safety net that
 * `proactive` checks separately.
 */

export type ScenarioRule =
  | "ref"
  | "three-clues"
  | "single-point"
  | "npc"
  | "clock"
  | "proactive"
  | "grounded"
  | "core-no-check"
  | "reachable"
  | "system"
  | "adapt";

export interface Violation {
  readonly rule: ScenarioRule;
  readonly message: string;
}

/** A system-only section a book must write (#134), as the checker names it. */
export interface RequiredSection {
  readonly key: SystemSectionName;
  readonly label: string;
}

/**
 * What the book's rule system tells the checker (ADR-0019, #134 — `src/rules`
 * answers, the domain can't ask): what a player character is called, and the
 * sections only its books have, which a book of it must write.
 */
export interface ScenarioTerms {
  readonly character: string;
  readonly sections: readonly RequiredSection[];
}

/** A clue's redundancy only counts when no roll can take it away. */
const ungated = (c: Clue) => c.check === undefined;

/** `sections`: the ones only this book's system has (#134), which it must
 *  write; none by default. */
export function checkScenario(s: Scenario, sections: readonly RequiredSection[] = []): Violation[] {
  const out: Violation[] = [];
  const bad = (rule: ScenarioRule, message: string) => out.push({ rule, message });
  const horror = s.horror ?? [];

  const facts = new Set(s.truth.facts.map((f) => f.id));
  const revelations = new Map(s.revelations.map((r) => [r.id, r]));
  const clues = new Map(s.clues.map((c) => [c.id, c]));
  const nodes = new Set([...s.npcs.map((n) => n.id), ...s.locations.map((l) => l.id)]);
  const carriers = new Set([
    ...nodes,
    ...s.proactive.map((p) => p.id),
    ...s.clocks.map((c) => c.id),
  ]);
  const core = s.revelations.filter((r) => r.core);

  // ── ref ──────────────────────────────────────────────────────────────────
  const ref = (where: string, id: string, pool: { has(id: string): boolean }, kind: string) => {
    if (!pool.has(id)) bad("ref", `${where} 引用了不存在的${kind}「${id}」。`);
  };
  const allIds = [
    ...facts,
    ...revelations.keys(),
    ...clues.keys(),
    ...carriers,
    ...horror.map((h) => h.id),
    ...s.endings.map((e) => e.id),
    ...(s.hooks ?? []).map((h) => h.id),
  ];
  const seen = new Set<string>();
  for (const id of allIds) {
    if (seen.has(id)) bad("ref", `id「${id}」重复了，每个实体的 id 必须唯一。`);
    seen.add(id);
  }
  if (core.length === 0) bad("ref", "没有核心结论：至少要有一个玩家必须得出的结论。");
  for (const r of s.revelations) for (const f of r.facts) ref(`结论「${r.id}」`, f, facts, "事实");
  for (const c of s.clues) {
    ref(`线索「${c.id}」`, c.revelation, revelations, "结论");
    for (const k of c.carriers) ref(`线索「${c.id}」的载体`, k, carriers, "载体");
    for (const n of c.leadsTo) ref(`线索「${c.id}」的去向`, n, nodes, "人物或地点");
    for (const f of c.facts) ref(`线索「${c.id}」`, f, facts, "事实");
  }
  const lostRefs = (owner: string, lost: OnLost) => {
    for (const [clue, to] of Object.entries(lost.moves)) {
      ref(`「${owner}」的线索迁移`, clue, clues, "线索");
      ref(`「${owner}」的线索迁移`, to, carriers, "载体");
      if (to === owner) bad("ref", `「${owner}」的线索「${clue}」迁回了它自己。`);
      if (clues.has(clue) && !clues.get(clue)!.carriers.includes(owner))
        bad("ref", `「${owner}」迁移了线索「${clue}」，但它本来就不在这里。`);
    }
  };
  const knowable = { has: (id: string) => facts.has(id) || clues.has(id) };
  for (const n of s.npcs) {
    for (const k of n.knows) ref(`人物「${n.id}」知道的`, k, knowable, "事实或线索");
    for (const l of [...n.lies, ...(n.variants ?? []).flatMap((v) => v.lies ?? [])]) {
      ref(`人物「${n.id}」的谎言`, l.about, knowable, "事实或线索");
      for (const e of l.exposedBy) ref(`人物「${n.id}」的谎言拆穿`, e, clues, "线索");
    }
    lostRefs(n.id, n.onDeath);
  }
  for (const l of s.locations) lostRefs(l.id, l.onDestroyed);
  for (const c of s.clocks)
    for (const seg of c.segments)
      for (const k of seg.clues) ref(`时钟「${c.id}」`, k, clues, "线索");
  for (const p of s.proactive)
    for (const k of p.delivers) ref(`主动节点「${p.id}」`, k, clues, "线索");
  for (const h of horror) ref(`恐怖时刻「${h.id}」`, h.at, carriers, "节点");
  for (const e of s.endings) {
    for (const r of e.requires) ref(`结局「${e.id}」`, r, revelations, "结论");
    if (e.clock !== undefined)
      ref(`结局「${e.id}」`, e.clock, new Set(s.clocks.map((c) => c.id)), "时钟");
  }
  for (const o of s.opening) ref("开场", o, nodes, "人物或地点");
  const anything = { has: (id: string) => seen.has(id) };
  for (const h of s.hooks ?? [])
    for (const t of h.ties) ref(`钩子「${h.id}」`, t, anything, "实体");

  // ── three-clues ──────────────────────────────────────────────────────────
  for (const r of core) {
    const own = s.clues.filter((c) => c.revelation === r.id && ungated(c));
    const at = new Set(own.flatMap((c) => c.carriers));
    const kinds = new Set(own.map((c) => c.vector));
    if (own.length < 3 || at.size < 2 || kinds.size < 2)
      bad(
        "three-clues",
        `核心结论「${r.id}」只有 ${own.length} 条不设检定的线索、${at.size} 个载体、${kinds.size} 种类型；` +
          "至少要 3 条线索、分布在 2 个以上载体、2 种以上类型（文献/社交/痕迹/主动）。",
      );
  }

  // ── reachable / single-point ─────────────────────────────────────────────
  const reached = (lost?: string) => reachableRevelations(s, lost);
  const everywhere = reached();
  for (const r of core)
    if (!everywhere.has(r.id)) bad("reachable", `从开场顺着线索调查，到不了核心结论「${r.id}」。`);
  const fine = s.endings.filter((e) => !e.bad);
  if (!fine.some((e) => e.requires.every((r) => everywhere.has(r))))
    bad("reachable", "从开场顺着线索调查，到不了任何一个非坏结局。");
  for (const n of [...s.npcs, ...s.locations]) {
    const after = reached(n.id);
    const cut = core.filter((r) => everywhere.has(r.id) && !after.has(r.id));
    if (cut.length > 0)
      bad(
        "single-point",
        `失去「${n.id}」（${"motive" in n ? "人物死亡" : "地点被毁"}）后，核心结论` +
          `${cut.map((r) => `「${r.id}」`).join("")}就到不了了。给这些线索加别的载体，或者写进它的${"motive" in n ? "死后" : "被毁后"}迁移。`,
      );
    // A live DM killed one and burned one, and lose_carrier handed back
    // nothing: "留下的：" and then empty.
    const lost = "motive" in n ? n.onDeath : n.onDestroyed;
    if (!lost.remains.trim())
      bad(
        "single-point",
        `「${n.id}」${"motive" in n ? "死后" : "被毁后"}什么都没留下：写一点能找到的痕迹（遗物、残页、目击者、传闻）。`,
      );
  }

  // ── npc ──────────────────────────────────────────────────────────────────
  for (const n of s.npcs) {
    if (n.knows.length === 0) bad("npc", `人物「${n.id}」什么都不知道，问话没有抓手。`);
    // ADR-0018: the DM voices minor characters; a load-bearing one needs an actor.
    if (n.tier === "minor" && mustBeKey(s, n))
      bad(
        "npc",
        `人物「${n.id}」承载核心线索或在撒谎，却标成次要人物：改成重要人物（tier: key），由独立 agent 扮演。`,
      );
    for (const l of n.lies) {
      if (l.exposedBy.length === 0)
        bad("npc", `人物「${n.id}」关于「${l.about}」的谎言没有任何线索能拆穿。`);
      if (!l.cover?.trim())
        bad(
          "npc",
          `人物「${n.id}」关于「${l.about}」的谎言没写对外说法（cover）：他嘴上到底怎么说？不写的话扮演时只能现编，一开口就露馅。`,
        );
    }
  }

  // ── clock ────────────────────────────────────────────────────────────────
  // Without one the world waits for the players (a live import passed with
  // none: only the clocks that existed were checked).
  if (s.clocks.length === 0)
    bad("clock", "没有时钟：没人行动时世界会怎样一步步变坏？至少写一个，走满连到坏结局。");
  for (const c of s.clocks) {
    if (c.segments.length === 0) bad("clock", `时钟「${c.id}」没有任何一格。`);
    c.segments.forEach((seg, i) => {
      if (!seg.consequence.trim())
        bad("clock", `时钟「${c.id}」第 ${i + 1} 格没有写具体后果（谁死、哪里被封、仪式到哪）。`);
    });
    if (!s.endings.some((e) => e.bad && e.clock === c.id))
      bad("clock", `时钟「${c.id}」走满之后没有对应的坏结局。`);
  }

  // ── proactive ────────────────────────────────────────────────────────────
  for (const r of core) {
    const net = s.proactive.some((p) => p.delivers.some((k) => clues.get(k)?.revelation === r.id));
    if (!net)
      bad("proactive", `核心结论「${r.id}」没有主动节点兜底：玩家卡住时，没人把它的线索送上门。`);
  }

  // ── grounded ─────────────────────────────────────────────────────────────
  for (const c of s.clues)
    if (c.facts.length === 0) bad("grounded", `线索「${c.id}」没有对应任何硬事实，是悬空的。`);
  for (const r of s.revelations)
    if (r.facts.length === 0) bad("grounded", `结论「${r.id}」没有揭示任何硬事实。`);

  // ── core-no-check ────────────────────────────────────────────────────────
  for (const c of s.clues)
    if (c.tier === "core" && c.check !== undefined)
      bad(
        "core-no-check",
        `核心线索「${c.id}」设了「${c.check}」检定；核心线索找对地方就该拿到，骰子只决定代价和附加信息。`,
      );

  // ── system ───────────────────────────────────────────────────────────────
  for (const sec of sections)
    if (s[sec.key] === undefined)
      bad("system", `没有写「${sec.label}」：这个规则系统的团本必须有。`);

  return out;
}

/**
 * The conclusions players reach by investigating from the opening: a clue is
 * found when one of its carriers is an open node; finding it opens the nodes
 * it leads to. With `lost`, that node is gone — its clues follow its written
 * moves, and it can no longer be visited.
 */
export function reachableRevelations(s: Scenario, lost?: string): Set<string> {
  const nodes = new Set([...s.npcs.map((n) => n.id), ...s.locations.map((l) => l.id)]);
  const lostNode = [...s.npcs, ...s.locations].find((n) => n.id === lost);
  const moves = lostNode
    ? ("onDeath" in lostNode ? lostNode.onDeath : lostNode.onDestroyed).moves
    : {};
  const where = (c: Clue) => {
    const at = c.carriers.filter((k) => k !== lost);
    const moved = moves[c.id];
    return moved !== undefined && moved !== lost ? [...at, moved] : at;
  };
  const open = new Set(s.opening.filter((o) => o !== lost && nodes.has(o)));
  const found = new Set<string>();
  for (let grew = true; grew;) {
    grew = false;
    for (const c of s.clues) {
      if (found.has(c.id) || !ungated(c) || !where(c).some((k) => open.has(k))) continue;
      found.add(c.id);
      grew = true;
      for (const n of c.leadsTo) if (n !== lost && nodes.has(n)) open.add(n);
    }
  }
  return new Set(s.clues.filter((c) => found.has(c.id)).map((c) => c.revelation));
}

/** One character at the table, as the adaptation sees them (#95). */
export interface PartyMember {
  readonly actorId: string;
  readonly name: string;
}

/** ADR-0018 — how many characters get hooks: at least one, at most ⌊n/2⌋+1. */
export function hookBounds(n: number): { min: number; max: number } {
  return n === 0 ? { min: 0, max: 0 } : { min: 1, max: Math.floor(n / 2) + 1 };
}

/** Pick who gets hooks: a random count within {@link hookBounds}, random people. */
export function pickHooked<T>(party: readonly T[], random: () => number = Math.random): T[] {
  const { min, max } = hookBounds(party.length);
  const k = min + Math.floor(random() * (max - min + 1));
  const pool = [...party];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, k);
}

/**
 * The adaptation's limits (#95, ADR-0017): the table may get hooks, new
 * people, places, clues and facts, and clues may change carriers — but the
 * 母本's truth stands (every fact, word for word), every core conclusion
 * stays core, every core clue stays a core clue to the same conclusion, and
 * between one and ⌊n/2⌋+1 characters get hooks (ADR-0018: hooks on
 * everyone crowd the story into personal subplots). The adapted copy must
 * also pass {@link checkScenario} on its own. `terms`: the book's system's.
 */
export function checkAdaptation(
  master: Scenario,
  adapted: Scenario,
  party: readonly PartyMember[],
  terms: ScenarioTerms,
): Violation[] {
  const out: Violation[] = [];
  const bad = (message: string) => out.push({ rule: "adapt", message });
  const facts = new Map(adapted.truth.facts.map((f) => [f.id, f.text]));
  for (const f of master.truth.facts)
    if (facts.get(f.id) !== f.text)
      bad(`母本的硬事实「${f.id}」被删改了；改编只能新增事实，原有的一字不改。`);
  const revelations = new Map(adapted.revelations.map((r) => [r.id, r]));
  for (const r of master.revelations.filter((x) => x.core))
    if (!revelations.get(r.id)?.core) bad(`母本的核心结论「${r.id}」被删掉或降成了非核心。`);
  for (const r of master.revelations.filter((x) => x.core))
    if (revelations.get(r.id)?.core && revelations.get(r.id)?.text !== r.text)
      bad(`母本的核心结论「${r.id}」的内容被改写了；改编不能改玩家要得出的结论。`);
  if (adapted.truth.summary !== master.truth.summary)
    bad("母本的真相摘要被改写了；改编只能新增事实，不能改真相。");
  const clues = new Map(adapted.clues.map((c) => [c.id, c]));
  for (const c of master.clues.filter((x) => x.tier === "core")) {
    const now = clues.get(c.id);
    if (!now || now.tier !== "core" || now.revelation !== c.revelation)
      bad(`母本的核心线索「${c.id}」被删掉、降级或改指了别的结论；只能换载体。`);
    else if (now.text !== c.text) bad(`母本的核心线索「${c.id}」的内容被改写了；只能换载体。`);
  }
  const endings = new Set(adapted.endings.map((e) => e.id));
  for (const e of master.endings) if (!endings.has(e.id)) bad(`母本的结局「${e.id}」被删掉了。`);
  const clocks = new Set(adapted.clocks.map((c) => c.id));
  for (const c of master.clocks)
    if (!clocks.has(c.id)) bad(`母本的时钟「${c.id}」被删掉了；世界不能因为改编就不动了。`);
  const hooks = adapted.hooks ?? [];
  const hooked = party.filter((m) => hooks.some((h) => h.investigator === m.actorId));
  const { min, max } = hookBounds(party.length);
  const who = terms.character;
  if (hooked.length < min) bad(`还没有任何${who}有钩子；至少给 ${min} 人埋一个。`);
  if (hooked.length > max)
    bad(
      `${hooked.length} 位${who}都有钩子，太多会把故事挤成个人戏；这桌 ${party.length} 人，最多 ${max} 人有钩子。`,
    );
  for (const h of hooks)
    if (!party.some((m) => m.actorId === h.investigator))
      bad(`钩子「${h.id}」挂在了不在这桌的「${h.investigator}」身上。`);
  return [...out, ...checkScenario(adapted, terms.sections)];
}
