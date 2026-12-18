import { npcTier, type Clue, type Scenario } from "./scenario.js";

/**
 * scenario-ledger.ts — the running state of a campaign's scenario and what the
 * DM reads from it (ADR-0017, #94). The engine holds the scenario and the
 * ledger; the DM pulls what it needs (a person, a place, the gaps) instead of
 * carrying the whole module in its prompt, and records what the players find
 * by clue id. Pure: the store and the tools are thin around this.
 */

export interface Ledger {
  /** Clue ids the players have found, in order. */
  readonly discovered: readonly string[];
  /** #96 — how many steps of each clock have fired. */
  readonly clocks?: Readonly<Record<string, number>>;
  /** #96 — proactive nodes already set in motion. */
  readonly triggered?: readonly string[];
  /** #96 — DM narrations since the last clue was found (the stall signal). */
  readonly quietBeats?: number;
  /** #97 — NPCs dead / places destroyed. */
  readonly lost?: readonly string[];
  /** #97 — clue id → carriers it moved to when its carrier was lost. */
  readonly moved?: Readonly<Record<string, readonly string[]>>;
  /** #98 — what the DM improvised, pinned to the npc / place it belongs to
   *  (or "world"), so it comes back with that entity next time. */
  readonly notes?: readonly { readonly on: string; readonly text: string }[];
  /** The ending the table reached (#101: a win is a win). */
  readonly ending?: string;
  /** #122 — how the players got there, when it wasn't the written way. */
  readonly endingHow?: string;
  /** #126 — npc id → the variant the DM settled on. */
  readonly settled?: Readonly<Record<string, string>>;
}

const notesOn = (ledger: Ledger, id: string) =>
  (ledger.notes ?? []).filter((n) => n.on === id).map((n) => `即兴设定：${n.text}`);

/** Where a clue can be found NOW: its written carriers minus the lost ones,
 *  plus wherever it moved (#97). */
export function liveCarriers(c: Clue, ledger: Ledger): string[] {
  const lost = ledger.lost ?? [];
  return [...new Set([...c.carriers, ...(ledger.moved?.[c.id] ?? [])])].filter(
    (k) => !lost.includes(k),
  );
}

/** This many narrations without a new clue = the table is stuck (#96). */
export const STALL_BEATS = 3;

export const EMPTY_LEDGER: Ledger = { discovered: [] };

const nameOf = (s: Scenario, id: string): string =>
  s.npcs.find((n) => n.id === id)?.name ?? s.locations.find((l) => l.id === id)?.name ?? id;

const clueLine = (s: Scenario, c: Clue, found: boolean) =>
  `- ${c.id}${found ? "（已发现）" : ""}［${c.vector}/${c.tier}${c.check ? `/需${c.check}` : ""}］→ 结论 ${c.revelation}：${c.text}` +
  (c.leadsTo.length > 0
    ? `（通向 ${c.leadsTo.map((n) => `${nameOf(s, n)}(${n})`).join("、")}）`
    : "");

/** What the DM opens the campaign with: the public side, the truth in brief,
 *  and an index of the nodes — the details are a tool call away. `words`:
 *  the book's system's (#134 — 「这桌调查员」 at a CoC table). */
export function scenarioBrief(s: Scenario, words: { readonly character: string }): string {
  const core = s.revelations.filter((r) => r.core);
  return [
    `【团本】《${s.title}》——${s.tone}`,
    "",
    "【玩家已知的开场】",
    s.public.hook,
    s.public.background,
    "",
    "【真相——只有你知道，严禁对玩家泄露】",
    s.truth.summary,
    "硬事实（跑团中任何时候都不能违背）：",
    ...s.truth.facts.map((f) => `- ${f.id}：${f.text}`),
    "",
    "【玩家要得出的核心结论】",
    ...core.map((r) => `- ${r.id}：${r.text}`),
    "",
    "【重要人物——由各自的 agent 扮演】" +
      (s.npcs
        .filter((n) => npcTier(s, n) === "key")
        .map((n) => `${n.name}(${n.id})`)
        .join("、") || "无"),
    "【次要人物——由你代言】" +
      (s.npcs
        .filter((n) => npcTier(s, n) !== "key")
        .map((n) => `${n.name}(${n.id})`)
        .join("、") || "无"),
    "【地点】" + s.locations.map((l) => `${l.name}(${l.id})`).join("、"),
    `【开场就能接触】${s.opening.map((o) => `${nameOf(s, o)}(${o})`).join("、")}`,
    `【世界时钟】${s.clocks.map((c) => `${c.name}(${c.id})`).join("、")}`,
    ...((s.hooks ?? []).length > 0
      ? [
          "",
          `【这桌${words.character}和故事的牵连——在合适的时候让它们浮出水面】`,
          ...(s.hooks ?? []).map((h) => `- ${h.name}：${h.text}`),
        ]
      : []),
    "",
    "人物的动机、秘密、所知与谎言用 npc_card 查；地点的线索用 place_card 查；还差哪些线索用 gap_view 查。玩家拿到一条线索时用 discover_clue 记下它的 id。",
  ].join("\n");
}

/**
 * The DM's card for a character. ADR-0018: a key character is played by their
 * own agent, so the DM gets what it needs to run the table — what they want,
 * hide, know, and what exposes their lies — but not the cover story itself,
 * which is the actor's line. A minor character the DM voices: they get it all.
 */
export function npcCard(s: Scenario, id: string, ledger: Ledger): string | undefined {
  const n = s.npcs.find((x) => x.id === id);
  if (!n) return undefined;
  const carried = s.clues.filter((c) => liveCarriers(c, ledger).includes(id));
  const dead = (ledger.lost ?? []).includes(id);
  const key = npcTier(s, n) === "key";
  return [
    `【${n.name}】(${n.id})${dead ? `——已死亡。留下：${n.onDeath.remains}` : ""}`,
    key ? "重要人物：由独立的 agent 扮演，台词不由你代说。" : "次要人物：由你代言。",
    ...(n.persona ? [`为人：${n.persona}`] : []),
    `动机：${n.motive}`,
    `资源：${n.resources}`,
    `秘密：${n.secret}`,
    `知道：${n.knows.join("、") || "无"}`,
    ...n.lies.map((l) =>
      key
        ? `谎言：关于 ${l.about}——${l.why}（能拆穿：${l.exposedBy.join("、")}）`
        : `谎言：关于 ${l.about}，对外说「${l.cover}」——${l.why}（能拆穿：${l.exposedBy.join("、")}）`,
    ),
    ...n.reactsTo.map(
      (r) => `${r.dmOnly ? "世界后果（演员不知道）" : "反应"}：${r.trigger} → ${r.action}`,
    ),
    ...(n.variants?.length
      ? ledger.settled?.[id]
        ? [`已定下：${ledger.settled[id]}`]
        : [
            "还没定是哪一种（按场上情况用 settle_npc 定下，定下前不能召他上场）：",
            ...n.variants.map(
              (v) =>
                `- ${v.id}：${v.when}${v.motive ? `；动机：${v.motive}` : ""}${v.secret ? `；秘密：${v.secret}` : ""}`,
            ),
          ]
      : []),
    `死后：${n.onDeath.remains}`,
    ...notesOn(ledger, id),
    "能从这个人身上得到的线索：",
    ...(carried.length > 0
      ? carried.map((c) => clueLine(s, c, ledger.discovered.includes(c.id)))
      : ["- 无"]),
  ].join("\n");
}

/** ADR-0018 — why a character can't be called on stage, or undefined if they
 *  can: only a key character, alive, plays themselves; the DM voices the rest. */
export function unsummonable(s: Scenario, ledger: Ledger, id: string): string | undefined {
  const n = s.npcs.find((x) => x.id === id);
  if (!n) return `团本里没有人物「${id}」。`;
  if ((ledger.lost ?? []).includes(id)) return `「${n.name}」已经死了。`;
  if (npcTier(s, n) !== "key") return `「${n.name}」是次要人物，由你直接代言，不用召唤。`;
  if (n.variants?.length && !ledger.settled?.[id])
    return `「${n.name}」是哪一种人还没定（${n.variants
      .map((v) => `${v.id}：${v.when}`)
      .join("；")}）。先按场上的情况（比如检定结果）用 settle_npc 定下来，再召他上场。`;
  return undefined;
}

/** #126 — the character as they turned out: base fields, the settled variant over them. */
function asSettled(n: Scenario["npcs"][number], ledger: Ledger) {
  const v = n.variants?.find((x) => x.id === ledger.settled?.[n.id]);
  if (!v) return n;
  return {
    ...n,
    ...(v.persona !== undefined && { persona: v.persona }),
    ...(v.motive !== undefined && { motive: v.motive }),
    ...(v.secret !== undefined && { secret: v.secret }),
    ...(v.inMind !== undefined && { inMind: v.inMind }),
    ...(v.lies !== undefined && { lies: v.lies }),
    ...(v.reactsTo !== undefined && { reactsTo: v.reactsTo }),
  };
}

/** #126 — the DM decides which way a character turned out; once, for good. */
export function settleNpc(
  s: Scenario,
  ledger: Ledger,
  id: string,
  variant: string,
): { ok: true; ledger: Ledger; text: string } | { ok: false; text: string } {
  const n = s.npcs.find((x) => x.id === id);
  if (!n) return { ok: false, text: `没有人物「${id}」。` };
  if (!n.variants?.length) return { ok: false, text: `「${n.name}」没有要定的分支。` };
  const was = ledger.settled?.[id];
  if (was) return { ok: false, text: `「${n.name}」已经定下是「${was}」，不能再改。` };
  const v = n.variants.find((x) => x.id === variant);
  if (!v)
    return {
      ok: false,
      text: `「${n.name}」没有分支「${variant}」。可选：${n.variants.map((x) => `${x.id}（${x.when}）`).join("、")}。`,
    };
  return {
    ok: true,
    ledger: { ...ledger, settled: { ...ledger.settled, [id]: variant } },
    text: `已定下：「${n.name}」是「${v.id}」（${v.when}）。现在可以召他上场了，他的扮演者只知道这一种自己。`,
  };
}

/**
 * The actor's card (ADR-0018): what the agent playing this character is
 * given — who they are, what they know (as text, not ids), how they lie and
 * what would make them give way, how they react, and whatever the DM has
 * improvised about them since. Read fresh each time they speak. Nobody plays
 * the dead: undefined.
 */
export function npcActorBrief(s: Scenario, id: string, ledger: Ledger): string | undefined {
  const found = s.npcs.find((x) => x.id === id);
  if (!found || (ledger.lost ?? []).includes(id)) return undefined;
  // #126 — not yet settled which way they turned out: nobody can play them.
  if (found.variants?.length && !ledger.settled?.[id]) return undefined;
  const n = asSettled(found, ledger);
  // 【补】 tells the owner what was patched in; the actor just plays it.
  const clean = (t: string) => t.replaceAll("【补】", "").trim();
  const text = (k: string) =>
    clean(
      s.truth.facts.find((f) => f.id === k)?.text ?? s.clues.find((c) => c.id === k)?.text ?? k,
    );
  return [
    `你是「${n.name}」。`,
    ...(n.persona ? [`你是这样的人：${clean(n.persona)}`] : []),
    ...(clean(n.motive) ? [`你想要的：${clean(n.motive)}`] : []),
    ...(clean(n.resources) ? [`你手里有：${clean(n.resources)}`] : []),
    ...(clean(n.secret) ? [`你藏着的事：${clean(n.secret)}`] : []),
    n.inMind
      ? `你知道、你以为的：${clean(n.inMind)}`
      : `你知道的事：${n.knows.map(text).join("；") || "没什么特别的"}`,
    ...n.lies.map(
      (l) =>
        `被问到「${l.topic ? clean(l.topic) : text(l.about)}」时，你的说法是：${clean(l.cover)}（因为${clean(l.why)}）。只有对方拿出这些证据时才松口：${l.exposedBy
          .map(text)
          .join("；")}`,
    ),
    // A consequence in the world is the DM's to play: the actor must not know its fate.
    ...n.reactsTo
      .filter((r) => !r.dmOnly)
      .map((r) => `遇到「${clean(r.trigger)}」时，你会：${clean(r.action)}`),
    ...(ledger.notes ?? []).filter((x) => x.on === id).map((x) => `（之前已经定下的：${x.text}）`),
  ].join("\n");
}

export function placeCard(s: Scenario, id: string, ledger: Ledger): string | undefined {
  const l = s.locations.find((x) => x.id === id);
  if (!l) return undefined;
  const carried = s.clues.filter((c) => liveCarriers(c, ledger).includes(id));
  const gone = (ledger.lost ?? []).includes(id);
  // CoC's horror beats (#134: a system section — other books have none).
  const horror = (s.horror ?? []).filter((h) => h.at === id);
  return [
    `【${l.name}】(${l.id})${gone ? `——已被毁。残留：${l.onDestroyed.remains}` : ""}`,
    l.description,
    ...horror.map((h) => `恐怖时刻：${h.text}`),
    `被毁后：${l.onDestroyed.remains}`,
    ...notesOn(ledger, id),
    "这里能找到的线索：",
    ...(carried.length > 0
      ? carried.map((c) => clueLine(s, c, ledger.discovered.includes(c.id)))
      : ["- 无"]),
  ].join("\n");
}

/** Each core conclusion: what the players have, what is still out there and
 *  where. The DM's view of where the table is stuck. */
export function gapView(s: Scenario, ledger: Ledger): string {
  return s.revelations
    .filter((r) => r.core)
    .map((r) => {
      const own = s.clues.filter((c) => c.revelation === r.id);
      const found = own.filter((c) => ledger.discovered.includes(c.id));
      const open = own.filter((c) => !ledger.discovered.includes(c.id));
      return [
        `${r.id}「${r.text}」：已发现 ${found.length}/${own.length}`,
        ...open.map((c) => {
          const at = liveCarriers(c, ledger);
          return at.length > 0
            ? `  · 未发现 ${c.id}，在 ${at.map((k) => `${nameOf(s, k)}(${k})`).join("、")}`
            : `  · 未发现 ${c.id}，已经没有活着的载体了`;
        }),
      ].join("\n");
    })
    .join("\n");
}

/** Record a found clue. Unknown ids are refused; finding one twice is a no-op. */
export function discoverClue(
  s: Scenario,
  ledger: Ledger,
  id: string,
): { ok: true; ledger: Ledger; text: string } | { ok: false; text: string } {
  const c = s.clues.find((x) => x.id === id);
  if (!c)
    return { ok: false, text: `没有线索「${id}」。用 place_card / npc_card / gap_view 查准 id。` };
  if (ledger.discovered.includes(id))
    return { ok: true, ledger, text: `线索「${id}」之前已经记过了。` };
  const next: Ledger = { ...ledger, discovered: [...ledger.discovered, id], quietBeats: 0 };
  const own = s.clues.filter((x) => x.revelation === c.revelation);
  const found = own.filter((x) => next.discovered.includes(x.id)).length;
  return {
    ok: true,
    ledger: next,
    text:
      `已记下线索「${id}」→ 结论 ${c.revelation}（已发现 ${found}/${own.length}）。` +
      (c.leadsTo.length > 0
        ? `它把调查引向：${c.leadsTo.map((n) => `${nameOf(s, n)}(${n})`).join("、")}。`
        : ""),
  };
}

// ── #96 the world moves ────────────────────────────────────────────────────

/** Each clock's next step and what it will do — the DM's view of pressure. */
export function clockView(s: Scenario, ledger: Ledger): string {
  return s.clocks
    .map((c) => {
      const fired = ledger.clocks?.[c.id] ?? 0;
      const next = c.segments[fired];
      return next
        ? `${c.name}(${c.id})：已走 ${fired}/${c.segments.length} 格；下一格「${next.text}」→ ${next.consequence}`
        : `${c.name}(${c.id})：已走满。`;
    })
    .join("\n");
}

/** Fire a clock's next step: its written consequence, the clues it puts into
 *  the world, and — on the last step — the doom it brings. */
export function advanceClock(
  s: Scenario,
  ledger: Ledger,
  id: string,
): { ok: true; ledger: Ledger; text: string } | { ok: false; text: string } {
  const c = s.clocks.find((x) => x.id === id);
  if (!c)
    return {
      ok: false,
      text: `没有时钟「${id}」。可选：${s.clocks.map((x) => x.id).join("、")}。`,
    };
  const fired = ledger.clocks?.[id] ?? 0;
  const seg = c.segments[fired];
  if (!seg) return { ok: false, text: `时钟「${c.name}」已经走满了。` };
  const next: Ledger = { ...ledger, clocks: { ...ledger.clocks, [id]: fired + 1 } };
  const last = fired + 1 === c.segments.length;
  const doom = last ? s.endings.find((e) => e.bad && e.clock === id) : undefined;
  return {
    ok: true,
    ledger: next,
    text: [
      `时钟「${c.name}」走到第 ${fired + 1}/${c.segments.length} 格：${seg.text}`,
      `后果（在叙事里让玩家感受到，不报刻度）：${seg.consequence}`,
      ...(seg.clues.length > 0
        ? [`这一格把这些线索放进了世界（玩家碰到时用 discover_clue 记）：${seg.clues.join("、")}`]
        : []),
      ...(doom ? [`时钟走满——坏结局：${doom.text}`] : []),
    ].join("\n"),
  };
}

/** The proactive nodes still to come, with what each brings. */
export function proactiveView(s: Scenario, ledger: Ledger): string {
  const open = s.proactive.filter((p) => !(ledger.triggered ?? []).includes(p.id));
  if (open.length === 0) return "主动节点都已经用过了。";
  return open
    .map((p) => {
      const fresh = p.delivers.filter((c) => !ledger.discovered.includes(c));
      return `${p.id}［${p.trigger}］${p.when} → ${p.who}，带来 ${fresh.join("、") || "（线索都已发现）"}`;
    })
    .join("\n");
}

/** Set a proactive node in motion: who turns up and which clues they bring. */
export function triggerProactive(
  s: Scenario,
  ledger: Ledger,
  id: string,
): { ok: true; ledger: Ledger; text: string } | { ok: false; text: string } {
  const p = s.proactive.find((x) => x.id === id);
  if (!p) return { ok: false, text: `没有主动节点「${id}」。用 proactive_view 查。` };
  if ((ledger.triggered ?? []).includes(id))
    return { ok: false, text: `主动节点「${id}」已经用过了。` };
  const clues = p.delivers
    .map((c) => s.clues.find((x) => x.id === c))
    .filter((c) => c !== undefined);
  return {
    ok: true,
    ledger: { ...ledger, triggered: [...(ledger.triggered ?? []), id], quietBeats: 0 },
    text: [
      `主动节点「${id}」：${p.who}`,
      "把这些线索带到玩家面前（他们拿到后用 discover_clue 记）：",
      ...clues.map((c) => `- ${c.id}：${c.text}`),
    ].join("\n"),
  };
}

/**
 * One DM narration happened (#96). Counts the quiet beats; once the table has
 * gone {@link STALL_BEATS} narrations without a new clue, returns a nudge
 * naming an unused stall/gap proactive node that still brings something new.
 */
export function noteBeat(s: Scenario, ledger: Ledger): { ledger: Ledger; hint?: string } {
  const quiet = (ledger.quietBeats ?? 0) + 1;
  const next: Ledger = { ...ledger, quietBeats: quiet };
  if (quiet < STALL_BEATS) return { ledger: next };
  const candidate = s.proactive.find(
    (p) =>
      (p.trigger === "stall" || p.trigger === "gap") &&
      !(ledger.triggered ?? []).includes(p.id) &&
      p.delivers.some((c) => !ledger.discovered.includes(c)),
  );
  const clock = s.clocks.find((c) => (ledger.clocks?.[c.id] ?? 0) < c.segments.length);
  return {
    ledger: next,
    hint:
      `【引擎提示】已经 ${quiet} 拍没有新线索了。` +
      (candidate
        ? `可以触发主动节点 ${candidate.id}（${candidate.when} → ${candidate.who}）：trigger_proactive。`
        : "") +
      (clock ? `也可以推进时钟 ${clock.id}：advance_clock。` : ""),
  };
}

// ── #97 刁民耐受: losing a carrier ───────────────────────────────────────────

/**
 * An NPC died or a place was destroyed. Its clues follow the moves the
 * scenario wrote (onDeath / onDestroyed); the DM gets what is left behind,
 * where each clue went, any clue now with nowhere to be found, and the
 * proactive nodes that answer a killing or a burning.
 */
export function loseCarrier(
  s: Scenario,
  ledger: Ledger,
  id: string,
): { ok: true; ledger: Ledger; text: string } | { ok: false; text: string } {
  const npc = s.npcs.find((n) => n.id === id);
  const place = s.locations.find((l) => l.id === id);
  if (!npc && !place) return { ok: false, text: `没有人物或地点「${id}」。` };
  if ((ledger.lost ?? []).includes(id))
    return { ok: false, text: `「${nameOf(s, id)}」已经记为失去了。` };
  const lost = npc ? npc.onDeath : place!.onDestroyed;
  const moved: Record<string, readonly string[]> = { ...ledger.moved };
  const carried = s.clues.filter((c) => liveCarriers(c, ledger).includes(id));
  const lines: string[] = [];
  for (const c of carried) {
    const to = lost.moves[c.id];
    if (to !== undefined && !(ledger.lost ?? []).includes(to)) {
      moved[c.id] = [...(moved[c.id] ?? []), to];
      lines.push(`- ${c.id} 转到 ${nameOf(s, to)}(${to})`);
    }
  }
  const next: Ledger = { ...ledger, lost: [...(ledger.lost ?? []), id], moved };
  const stranded = carried.filter(
    (c) => !next.discovered.includes(c.id) && liveCarriers(c, next).length === 0,
  );
  const answer = s.proactive.filter(
    (p) => p.trigger === "killed" && !(ledger.triggered ?? []).includes(p.id),
  );
  return {
    ok: true,
    ledger: next,
    text: [
      `已记下：${nameOf(s, id)}${npc ? "死了" : "被毁了"}。留下的：${lost.remains}`,
      ...(lines.length > 0 ? ["线索的去向（照这个在叙事里安排）：", ...lines] : []),
      ...(stranded.length > 0
        ? [
            `这些线索已经没有地方能找到了：${stranded.map((c) => c.id).join("、")}——用 gap_view 看还剩哪些路，必要时 trigger_proactive。`,
          ]
        : []),
      ...(answer.length > 0
        ? [
            `世界会对此做出反应，可以触发：${answer.map((p) => `${p.id}（${p.when} → ${p.who}）`).join("；")}`,
          ]
        : []),
    ].join("\n"),
  };
}

// ── #98 the improvisation ledger ────────────────────────────────────────────

/**
 * Write down something the DM made up at the table — a bartender's name, what
 * the priest said about the bells — pinned to the npc or place it belongs to
 * ("world" for the rest). It comes back with that entity's card. Improvisation
 * fills in around the truth: it can't be pinned to a hard fact or a clue,
 * which are the scenario's and don't change. Nor can it go on after the
 * ending: a live DM, past its win, used it to write itself a new "真相" for
 * the epilogue.
 */
export function noteFact(
  s: Scenario,
  ledger: Ledger,
  on: string,
  text: string,
): { ok: true; ledger: Ledger; text: string } | { ok: false; text: string } {
  if (!text.trim()) return { ok: false, text: "设定内容是空的。" };
  if (ledger.ending)
    return {
      ok: false,
      text: `结局「${ledger.ending}」已经达成，不再添新设定。余波照结局和硬事实收尾，不另起新真相、新线索。`,
    };
  if (s.truth.facts.some((f) => f.id === on) || s.clues.some((c) => c.id === on))
    return {
      ok: false,
      text: `「${on}」是团本的硬事实或线索，不能即兴改写。即兴设定挂在人物、地点或 world 上。`,
    };
  const known =
    on === "world" || s.npcs.some((n) => n.id === on) || s.locations.some((l) => l.id === on);
  if (!known)
    return { ok: false, text: `没有人物或地点「${on}」。即兴出来的新角色、新地方挂在 world 上。` };
  return {
    ok: true,
    ledger: { ...ledger, notes: [...(ledger.notes ?? []), { on, text: text.trim() }] },
    text: `已记下（${on === "world" ? "world" : nameOf(s, on)}）：${text.trim()}`,
  };
}

/** Improvised world details, for the situation view. */
export function worldNotes(ledger: Ledger): string {
  const w = notesOn(ledger, "world");
  return w.length > 0 ? w.join("\n") : "（还没有）";
}

// ── endings ────────────────────────────────────────────────────────────────

/** Each ending and whether the table has what it needs (a clue toward each
 *  required conclusion), so the DM sees when an ending is in reach. */
export function endingView(s: Scenario, ledger: Ledger): string {
  if (ledger.ending) {
    const e = s.endings.find((x) => x.id === ledger.ending);
    return `已达成结局 ${ledger.ending}：${e?.text ?? ""}`;
  }
  const has = (r: string) =>
    s.clues.some((c) => c.revelation === r && ledger.discovered.includes(c.id));
  return s.endings
    .map((e) => {
      const need = e.requires.filter((r) => !has(r));
      return (
        `${e.id}${e.bad ? "（坏结局，时钟 " + (e.clock ?? "") + " 走满）" : ""}：${e.text}` +
        (e.bad ? "" : need.length === 0 ? " ——条件已具备" : ` ——还差结论 ${need.join("、")}`)
      );
    })
    .join("\n");
}

/**
 * Record the ending the table reached. #122: its written conditions are
 * checked — each conclusion it needs has a clue found, a doom's clock has
 * run out — so the DM can't call an ending early. But a win is a win: the
 * players may get there by a road the scenario never wrote (burn the thing
 * before reading about it). Then `how` says how, and it goes on record.
 */
export function reachEnding(
  s: Scenario,
  ledger: Ledger,
  id: string,
  how?: string,
): { ok: true; ledger: Ledger; text: string } | { ok: false; text: string } {
  const e = s.endings.find((x) => x.id === id);
  if (!e)
    return {
      ok: false,
      text: `没有结局「${id}」。可选：${s.endings.map((x) => x.id).join("、")}。`,
    };
  if (ledger.ending) return { ok: false, text: `已经达成过结局「${ledger.ending}」。` };
  const has = (r: string) =>
    s.clues.some((c) => c.revelation === r && ledger.discovered.includes(c.id));
  const clock = e.clock ? s.clocks.find((c) => c.id === e.clock) : undefined;
  const unmet = e.bad
    ? clock && (ledger.clocks?.[clock.id] ?? 0) < clock.segments.length
      ? [`时钟 ${clock.id} 还没走满`]
      : []
    : e.requires.filter((r) => !has(r)).map((r) => `结论 ${r} 还没有任何线索`);
  const why = how?.trim();
  if (unmet.length > 0 && !why)
    return {
      ok: false,
      text: `结局「${id}」的条件还不具备：${unmet.join("；")}。如果玩家确实用别的办法走到了这里，带上 how 写明他们是怎么做到的。`,
    };
  return {
    ok: true,
    ledger: { ...ledger, ending: id, ...(unmet.length > 0 && why && { endingHow: why }) },
    text: `已记下结局「${id}」：${e.text}\n照它主持收尾和余波；结局已定的事不再翻案。`,
  };
}

// ── #145 social contests: what pressing a character takes ──────────────────

/**
 * What a social contest needs (#145), as the evidence the table holds says:
 * `hard` — some of the relevant clues found; `extreme` — none, but the
 * players have indirect support (another lead, a sound inference); `criticals`
 * — nothing at all: that many criticals in a row, one per relevant clue. A
 * rule system says it in its own difficulty (`checks.difficulty.contest`).
 */
export type ContestNeed =
  | { readonly level: "hard" }
  | { readonly level: "extreme" }
  | { readonly level: "criticals"; readonly count: number };

/** What the engine rules on a social contest: refused (it can't be counted),
 *  no roll (the evidence is all on the table: they give way as their card
 *  says), or a roll at `need`. `text` says which evidence and why. */
export type ContestRuling =
  | { readonly kind: "refused"; readonly text: string }
  | { readonly kind: "gives-in"; readonly text: string }
  | { readonly kind: "roll"; readonly need: ContestNeed; readonly text: string };

/** What a social contest is aimed at: whom, which lie (its `about` id) or
 *  core conclusion, and whether the players have indirect support. */
export interface ContestQuery {
  readonly npc: string;
  readonly against: string;
  readonly basis?: boolean;
}

/** #145 — the engine's ruling on a contest, from a campaign's scenario and
 *  ledger as they stand (`call_check` asks it). */
export type ContestJudge = (q: ContestQuery) => ContestRuling;

/**
 * #145 — pressing a character (persuade / intimidate / fast talk) about what
 * they hide: the difficulty isn't the DM's feel, it is how much of the
 * relevant evidence the table has found. Aimed at one of their lies (by its
 * `about` id), the relevant clues are what exposes it; aimed at a core
 * conclusion, the core clues pointing to it. All found → no roll; some →
 * hard; none → extreme with indirect support (`basis`), else one critical per
 * relevant clue, in a row. A request that touches no lie (lend the keys) has
 * nothing to count: refused, the DM sets the ladder itself.
 */
export function socialContest(s: Scenario, ledger: Ledger, q: ContestQuery): ContestRuling {
  const found = s.npcs.find((x) => x.id === q.npc);
  if (!found) return { kind: "refused", text: `团本里没有人物「${q.npc}」。` };
  if ((ledger.lost ?? []).includes(q.npc))
    return { kind: "refused", text: `「${found.name}」已经死了。` };
  const n = asSettled(found, ledger);
  const lie = n.lies.find((l) => l.about === q.against);
  const revelation = s.revelations.find((r) => r.id === q.against);
  const options = () =>
    [
      ...n.lies.map((l) => `${l.about}（他的谎言）`),
      ...s.revelations.filter((r) => r.core).map((r) => `${r.id}（核心结论）`),
    ].join("、");
  if (!lie && !revelation)
    return {
      kind: "refused",
      text: `「${q.against}」既不是「${n.name}」的谎言，也不是一个结论。against 可选：${options()}。不针对谎言或核心结论的请求（借东西、帮个忙）没有可数的线索——不填 npc/against，你按筹码自己定难度。`,
    };
  if (!lie && revelation && !revelation.core)
    return {
      kind: "refused",
      text: `「${revelation.id}」不是核心结论。冲着谎言去就写那条谎言的 about；可选：${options()}。`,
    };
  const relevant = lie
    ? lie.exposedBy
    : s.clues.filter((c) => c.revelation === q.against && c.tier === "core").map((c) => c.id);
  const target = lie
    ? `「${n.name}」关于 ${lie.about} 的谎言（能拆穿它的线索：${relevant.join("、") || "无"}）`
    : `核心结论 ${revelation!.id}「${revelation!.text}」（指向它的核心线索：${relevant.join("、") || "无"}）`;
  if (relevant.length === 0)
    return {
      kind: "refused",
      text: `${target}没有可数的线索——不填 npc/against，你按筹码自己定难度。`,
    };
  const have = relevant.filter((c) => ledger.discovered.includes(c));
  if (have.length === relevant.length)
    return {
      kind: "gives-in",
      text: `${target}：玩家全拿到了。不用掷——证据摆在面前，「${n.name}」按他卡上写的松口。点他时在 direction 里告诉他对方出示了哪些证据；他交出的线索用 discover_clue 记下。`,
    };
  if (have.length > 0)
    return {
      kind: "roll",
      need: { level: "hard" },
      text: `${target}：玩家拿到了 ${have.join("、")}，还差 ${relevant.filter((c) => !have.includes(c)).join("、")}`,
    };
  if (q.basis)
    return {
      kind: "roll",
      need: { level: "extreme" },
      text: `${target}：一条都没拿到，但有间接线索或合理推理`,
    };
  return {
    kind: "roll",
    need: { level: "criticals", count: relevant.length },
    text: `${target}：一条都没拿到，也没有间接依据——硬逼，${relevant.length} 条线索就要连续 ${relevant.length} 次大成功`,
  };
}
