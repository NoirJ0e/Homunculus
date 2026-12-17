import type { RuleSystem } from "./campaign.js";

/**
 * scenario.ts — an investigation scenario as a SITUATION, not a plot (ADR-0017).
 *
 * A graph, not a tree: people, places and events are nodes; clues are the
 * edges (a clue found at one node can open up others). Players move in any
 * order; every core conclusion is reachable along several paths; clocks and
 * proactive nodes keep the world moving when nobody does. Everything refers
 * to everything else by id, so the engine can check the structure (see
 * `scenario-check.ts`) and hold the running state, while the DM pulls what it
 * needs.
 *
 * The same shape is a 母本 (a campaign-agnostic scenario, in the library) and
 * the copy a campaign adapts and runs.
 */

/** An unchangeable fact of the truth. Play may never contradict it. */
export interface Fact {
  readonly id: string;
  readonly text: string;
}

export interface Truth {
  /** What really happened, who, why — short enough to hold in one's head. */
  readonly summary: string;
  readonly facts: readonly Fact[];
}

/** A conclusion the players must (core) or may reach. Core ones carry the
 *  story forward. */
export interface Revelation {
  readonly id: string;
  readonly text: string;
  readonly core: boolean;
  /** The facts this conclusion uncovers. */
  readonly facts: readonly string[];
}

/** How a clue reaches the players. Redundancy must span kinds: three clues of
 *  one kind tend to fail together. */
export type ClueVector = "document" | "social" | "trace" | "proactive";

export interface Clue {
  readonly id: string;
  readonly text: string;
  /** The conclusion it points to. */
  readonly revelation: string;
  readonly vector: ClueVector;
  /** core: found by looking in the right place with the right means, never
   *  behind a roll. bonus: extra colour or leverage, may need a check. */
  readonly tier: "core" | "bonus";
  /** Where it can be found: npc / location / proactive-node / clock ids. More
   *  than one = the clue survives losing any one of them. */
  readonly carriers: readonly string[];
  /** Nodes (npc / location ids) finding it opens up — the graph's edges. */
  readonly leadsTo: readonly string[];
  /** The facts it rests on (no clue may float free of the truth). */
  readonly facts: readonly string[];
  /** A skill that must succeed to get it — bonus clues only. */
  readonly check?: string;
}

/** What is left when a carrier is gone (an NPC killed, a place burned): the
 *  trace it leaves, and where each of its clues goes instead. */
export interface OnLost {
  readonly remains: string;
  /** clue id → the carrier that takes it over. */
  readonly moves: Readonly<Record<string, string>>;
}

export interface Lie {
  /** What they lie about (a fact or clue id). */
  readonly about: string;
  /** #126 — the subject in a few words, as the character would think of it
   *  (「1912 年那份卷宗」); the actor's card uses it instead of the whole
   *  fact or clue text. */
  readonly topic?: string;
  /** What they actually SAY instead — the cover story (#105: cards that only
   *  held the truth left the NPC to improvise a lie, and it gave itself away
   *  in the first line). It should hold up against common sense, so only the
   *  evidence in `exposedBy` breaks it. */
  readonly cover: string;
  readonly why: string;
  /** Clue ids that expose it. */
  readonly exposedBy: readonly string[];
}

export interface Reaction {
  /** What sets them off ("被问到码头那晚", "调查员闯进教堂"). */
  readonly trigger: string;
  readonly action: string;
  /** #125 — a consequence in the world or a note to the KP ("he is found
   *  dead in the cellar", "the module suggests…"), not something they choose
   *  to do: the DM sees it, their actor never does (it would know its own fate). */
  readonly dmOnly?: true;
}

/** ADR-0018 — who plays them. A key NPC (carries core clues, tells lies that
 *  matter, moves the situation) is played by their own agent; a minor one
 *  is voiced by the DM. Absent on older scenarios: see {@link npcTier}. */
export type NpcTier = "key" | "minor";

/**
 * #126 — one way a character may turn out, decided in play (「若法律检定成功，他
 * 热情友好；失败，他索贿后反悔」). Until the DM settles it, nobody plays them;
 * once settled, its fields replace the base ones on the actor's card.
 */
export interface NpcVariant {
  readonly id: string;
  /** When it is this one — for the DM ("调查员的法律检定失败"). */
  readonly when: string;
  readonly persona?: string;
  readonly motive?: string;
  readonly secret?: string;
  readonly inMind?: string;
  /** Lies and reactions that only this way of them has (replace the base). */
  readonly lies?: readonly Lie[];
  readonly reactsTo?: readonly Reaction[];
}

export interface Npc {
  readonly id: string;
  readonly name: string;
  readonly tier?: NpcTier;
  /** #125 — who they are to meet and how they talk (an actor's voice). */
  readonly persona?: string;
  /** #125 — what they know and believe, in their own terms (the actor's card;
   *  `knows` stays the DM's ids). */
  readonly inMind?: string;
  /** #126 — ways they may turn out, settled in play; base fields hold what
   *  is true either way. */
  readonly variants?: readonly NpcVariant[];
  readonly motive: string;
  readonly resources: string;
  readonly secret: string;
  /** Fact or clue ids they know. */
  readonly knows: readonly string[];
  readonly lies: readonly Lie[];
  readonly reactsTo: readonly Reaction[];
  readonly onDeath: OnLost;
}

export interface Location {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly onDestroyed: OnLost;
}

export interface ClockSegment {
  readonly text: string;
  /** What concretely changes in the world (who dies, what is sealed). */
  readonly consequence: string;
  /** Clue ids this step releases into the world. */
  readonly clues: readonly string[];
}

/** What happens if nobody acts, step by step; the last step is the doom. */
export interface Clock {
  readonly id: string;
  readonly name: string;
  readonly segments: readonly ClockSegment[];
}

export type ProactiveTrigger = "stall" | "gap" | "killed" | "loud" | "clock";

/** The world coming to the players: who turns up, bringing which clues. */
export interface ProactiveNode {
  readonly id: string;
  readonly trigger: ProactiveTrigger;
  /** The concrete condition ("停滞 3 拍", "杀了沈管家"). */
  readonly when: string;
  readonly who: string;
  readonly delivers: readonly string[];
}

/** A moment planted on a node — the items of a system section (CoC's 恐怖时刻). */
export interface HorrorBeat {
  readonly id: string;
  readonly text: string;
  /** The node it happens at. */
  readonly at: string;
}

/**
 * #134 — a section only some rule systems' books have (ADR-0019 写本): CoC's
 * horror beats. Which system's books have which is `src/rules`' to say; a
 * book of that system must write it, other books never do.
 */
export type SystemSectionName = "horror";

export interface Ending {
  readonly id: string;
  readonly text: string;
  /** Revelation ids it needs. */
  readonly requires: readonly string[];
  /** A doom: the clock ran out. */
  readonly bad: boolean;
  /** The clock whose last step brings it (bad endings). */
  readonly clock?: string;
}

/** What the players may know before play — all the owner sees by default. */
export interface PublicPart {
  readonly hook: string;
  readonly background: string;
}

/** A tie between this table's investigator and the story (#95, the
 *  adaptation layer — a 母本 has none). Built from what is already on their
 *  card; it doesn't rewrite them. */
export interface Hook {
  readonly id: string;
  /** The investigator's actor id. */
  readonly investigator: string;
  readonly name: string;
  readonly text: string;
  /** The npc / location / clue / fact ids it ties into. */
  readonly ties: readonly string[];
}

export interface Scenario {
  readonly title: string;
  /** The book's rule system (#134: any of them, not only CoC). */
  readonly system: RuleSystem;
  readonly tone: string;
  readonly public: PublicPart;
  readonly truth: Truth;
  readonly revelations: readonly Revelation[];
  readonly clues: readonly Clue[];
  readonly npcs: readonly Npc[];
  readonly locations: readonly Location[];
  readonly clocks: readonly Clock[];
  readonly proactive: readonly ProactiveNode[];
  /** A system section (#134): CoC's 恐怖时刻; absent from other systems' books. */
  readonly horror?: readonly HorrorBeat[];
  readonly endings: readonly Ending[];
  /** The nodes open from the first scene. */
  readonly opening: readonly string[];
  /** The adaptation's ties to this table's investigators (campaign copy only). */
  readonly hooks?: readonly Hook[];
}

/** A character's tier: as written, or — on a scenario written before tiers —
 *  key when they carry a core clue or hold a lie, else minor. */
export function npcTier(s: Scenario, n: Npc): NpcTier {
  if (n.tier) return n.tier;
  return mustBeKey(s, n) ? "key" : "minor";
}

/** Carries a core clue or holds a lie: too load-bearing for the DM to voice. */
export function mustBeKey(s: Scenario, n: Npc): boolean {
  return (
    n.lies.length > 0 ||
    (n.variants ?? []).some((v) => (v.lies ?? []).length > 0) ||
    s.clues.some((c) => c.tier === "core" && c.carriers.includes(n.id))
  );
}
