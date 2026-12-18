/**
 * protocol.ts — the Web substrate's wire types, shared by the server and the
 * SPA. Keep it types + plain constants (web/ imports it).
 */
import type { ActorId } from "../../domain/ids.js";
import type { Speaker, ThrownDice } from "../../domain/post.js";
import type { DiceNeed } from "../../domain/dice-sum.js";
import type { CardDrafts } from "../../runtime/card-creation-session.js";
import type { PrepReport, PrepStatus } from "../../ports/scenario-store.js";
import type { Scenario } from "../../domain/scenario.js";
import type { Ledger } from "../../domain/scenario-ledger.js";

/** #100 — the whole scenario and how far the table has got, for an owner who
 *  chose spoilers (GET /api/campaigns/:id/scenario). */
export interface ScenarioView {
  readonly scenario: Scenario;
  readonly ledger: Ledger;
  /** #121 — full prep's report, when it was made that way. */
  readonly report?: PrepReport;
}

/** #155 — what one agent-played character remembers, for the campaign's
 *  owner only (GET /api/campaigns/:id/memories). Each entry shows the posts it
 *  cites; a cite whose post is no longer on record shows its number only. */
export interface MemoryView {
  readonly actorId: string;
  readonly name: string;
  /** #158 — they died: what they remember is sealed. */
  readonly sealed?: true;
  readonly entries: readonly {
    readonly kind: "memory" | "belief";
    readonly text: string;
    readonly source?: string;
    readonly confidence?: string;
    readonly cites: readonly { seq: number; speaker?: string; prose?: string }[];
  }[];
}

export type { AiTeammateView } from "../../runtime/ai-cards.js";
export type { Speaker, ShownDie, ThrownDice } from "../../domain/post.js";
export type { DiceNeed } from "../../domain/dice-sum.js";

export type SceneEvent =
  | {
      readonly kind: "post";
      readonly speaker: Speaker;
      readonly prose: string;
      /** Out-of-character table talk — shown, never reaches the engine. */
      readonly ooc?: boolean;
      /** An explicit pass (ADR-0003: distinct from silence). */
      readonly pass?: boolean;
      readonly mentions?: readonly ActorId[];
      /** #117 — a reply meant for one player only (a command's outcome):
       *  only their page gets it. */
      readonly to?: string;
      /** #149 — a roll's dice, as the engine decided them: the page tumbles
       *  them (live posts only) before showing the line. */
      readonly dice?: ThrownDice;
    }
  /** Which actors the table is blocked on right now (empty = nobody), and the
   *  check they must roll, if any (never a DC — see {@link CheckView}). */
  | {
      readonly kind: "waiting";
      readonly actors: readonly ActorId[];
      readonly check?: CheckView;
      /** ADR-0022 #140 — a roll's result waits on its roller's choice (a
       *  机制村规's: 「用掉它：失败 → 成功」 / 「不用」), sent back as the
       *  `check` command's `use` (yes / no). */
      readonly offer?: OfferView;
    }
  /** ADR-0018 — the scenario's key characters on stage in this scene right now
   *  (replayed in order, so the latest one is the truth). */
  | { readonly kind: "presence"; readonly guests: readonly Speaker[] }
  /** The card room's card as it stands — its builder's generic snapshot (#132:
   *  no system's shape on the wire); the panel shows the latest. */
  | { readonly kind: "draft"; readonly drafts: CardDrafts }
  /** Something behind the table failed (a runner threw) — shown, never silent. */
  | { readonly kind: "error"; readonly message: string }
  /** Navigate the page to a scene (a campaign was just opened). Live
   *  only — never replayed, so refreshing the lobby does not jump again. */
  | { readonly kind: "goto"; readonly campaign: string; readonly scene: string }
  /** ADR-0020 #137 — open a page that is not a room (a book was written →
   *  its success page). Live only, like goto. */
  | { readonly kind: "open"; readonly path: string };

/** The check a waiting player must roll (#133), in their system's words: what
 *  kind of roll (「检定」「攻击」) and the extra dice they may declare — CoC
 *  奖励骰/惩罚骰, D&D 优势/劣势 — sent back as the `check` command's `modifier`. */
export interface CheckView {
  readonly skill: string;
  readonly label: string;
  /** #145 — what the roll needs, when the system tells the roller (CoC
   *  「需要连续 3 次大成功」: they roll more than once). Absent: a plain roll. */
  readonly requirement?: string;
  readonly modifiers: readonly {
    readonly id: string;
    readonly label: string;
    /** #150 — the dice with this declaration (a bonus die: one D10 more). */
    readonly need: DiceNeed;
  }[];
  /** #150 — the dice the roll takes (no extra dice declared), for the dice
   *  tray to hold: a check's are its system's, a `call_roll`'s its own. */
  readonly need: DiceNeed;
}

/** A choice put to a roller after their roll (ADR-0022 #140), in words. */
export interface OfferView {
  /** The 村规 it comes from (「暂存的大成功」). */
  readonly rule: string;
  readonly take: string;
  readonly decline: string;
}

/** The lobby is this reserved room: the writing assistant's conversation (ADR-0014, ADR-0020). */
export const LOBBY = { campaign: "lobby", scene: "main" } as const;

/** Vault card rooms live under this reserved campaign id (ADR-0016): a card
 *  made outside any campaign. Its rooms are `card-…` scenes like a campaign's. */
export const VAULT = { campaign: "vault" } as const;

/** A rule system the table knows (GET /api/systems, ADR-0019). */
export interface SystemView {
  readonly id: string;
  readonly label: string;
  readonly shortLabel: string;
  /** Cards can be made in the vault for it. */
  readonly vault: boolean;
}

/** One card in the player's vault (GET /api/cards). */
export interface VaultCardView {
  readonly id: string;
  readonly system: string;
  readonly createdAt: string;
  readonly origin?: string;
  readonly persona: {
    readonly name: string;
    readonly temperament: string;
    readonly goals: readonly string[];
    readonly background?: string;
    readonly voice?: string;
  };
  /** What the character is, beside the name (「记者」) — its system says (#131). */
  readonly headline?: string;
  /** The sheet as display lines, rendered by its system (#131) — the page
   *  doesn't know any system's fields. */
  readonly summary: readonly string[];
}

/** A campaign's table state for its page (GET /api/campaigns/:id) — the owner
 *  controls and the open gate read it; the server stays the gate's authority. */
export interface CampaignState {
  readonly id: string;
  /** #117 — who is looking (their actor id at this table): the page shows
   *  「轮到你了」 only when the table waits on them. */
  readonly me?: string;
  readonly title: string;
  /** The rule system — which vault cards can be seated here (#88). */
  readonly system: string;
  /** Where the campaign's scenario prep stands (ADR-0017); absent = none. */
  readonly prep?: PrepStatus;
  /** #100 — the owner chose to see the whole scenario. */
  readonly spoiler: boolean;
  readonly isOwner: boolean;
  /** The local player has a seat on the roster. */
  readonly seated: boolean;
  /** Scenes the local player can open ("main" first) — never a scene whose
   *  members exclude them (ADR-0005: the scene IS the visibility unit). */
  readonly scenes: readonly string[];
  /** The AIDM is running in this campaign's main scene. */
  readonly started: boolean;
  /** The table was paused for tonight (the AIDM winds down; #69). */
  readonly paused: boolean;
  readonly roster: readonly {
    readonly actorId: string;
    readonly name: string;
    readonly kind: "human" | "ai";
    readonly approved: boolean;
    /** ADR-0023 #157 — how hurt they are, once the engine keeps it. */
    readonly vitals?: { readonly hp: number; readonly max: number; readonly status: string };
  }[];
  readonly exceptions: readonly { readonly item: string; readonly note?: string }[];
  /** ADR-0022 #147 — the 村规 this table enabled, at the version it copied. */
  readonly houseRules: readonly {
    readonly id: string;
    readonly label: string;
    readonly version: number;
  }[];
  /** The table has opened once: its 村规 can't be changed any more. */
  readonly rulesLocked: boolean;
  /** ADR-0022 #140 — what each seat holds under the enabled 机制村规 (absent:
   *  no enabled rule keeps any). */
  readonly resources?: readonly {
    readonly actorId: string;
    readonly name: string;
    readonly items: readonly {
      readonly label: string;
      readonly count: number;
      readonly max: number;
    }[];
  }[];
}

/** One row of the lobby's campaign list (GET /api/campaigns). */
/** ADR-0020 — a book on the player's shelf (GET /api/shelf): what you pick a
 *  campaign by, without spoilers. */
export interface ShelfBookView {
  readonly id: string;
  readonly title: string;
  readonly premise: string;
  readonly system: string;
  /** The system's short name (「CoC7」). */
  readonly systemLabel: string;
  /** Its latest version, and when that was made. */
  readonly version: number;
  readonly updatedAt: string;
  readonly visibility: "public" | "private";
  /** On the player's own (private) shelf. */
  readonly mine: boolean;
  /** ADR-0022 #148 — the 村规 this version recommends that the player can see
   *  and that apply to its system (ticked by default when opening with it).
   *  Someone else's private rule is left out, name and all. */
  readonly houseRules: readonly { readonly id: string; readonly label: string }[];
}

/** ADR-0022 #146 — a 文字村规 the player can see (GET /api/house-rules): its
 *  latest version, whole — a public rule's text is what enabling it adds. */
export interface HouseRuleView {
  readonly id: string;
  readonly label: string;
  /** The systems it applies to, with their short names (「CoC7」). */
  readonly systems: readonly { readonly id: string; readonly label: string }[];
  readonly version: number;
  readonly updatedAt: string;
  readonly visibility: "public" | "private";
  /** The player wrote it: theirs to edit and to make public / private. */
  readonly mine: boolean;
  readonly text: { readonly dm: string; readonly npc?: string; readonly chargen?: string };
  /** What changed in this version. */
  readonly note?: string;
  /** #140 — a 机制村规: built in (written in code), no one's to edit. */
  readonly mechanical?: boolean;
}

/** The answer to a 村规 change (POST /api/house-rules…): the rule as it now
 *  stands, or why not — `error` in words the page shows as is. */
export type HouseRuleReply =
  | { readonly ok: true; readonly rule: HouseRuleView }
  | { readonly ok: false; readonly status: 400 | 403 | 404; readonly error: string };

/** ADR-0020 #137 — a book being written for the player (GET /api/writing). */
export interface WritingJobView {
  readonly id: string;
  readonly premise: string;
  readonly systemLabel: string;
  readonly mode: "quick" | "full";
  readonly since: string;
  readonly state: "writing" | "failed";
  readonly stage?: string;
  readonly reason?: string;
}

export interface CampaignSummary {
  readonly id: string;
  readonly title: string;
}

export type Inbound =
  | { readonly kind: "prose"; readonly text: string }
  | { readonly kind: "ooc"; readonly text: string }
  | { readonly kind: "pass" };
