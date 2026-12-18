import type { CampaignHouseRule, CampaignSetup } from "../domain/campaign.js";
import { actorId, campaignId, sceneId, type CampaignId } from "../domain/ids.js";
import { EMPTY_LEDGER } from "../domain/scenario-ledger.js";
import { STATUS_LABEL } from "../domain/vitals.js";
import type { Referee } from "../engine/referee.js";
import type { CampaignMeta } from "../ports/campaign-meta-store.js";
import type { RosterEntry } from "../domain/card-lifecycle.js";
import type { LibraryEntry, ScenarioLibrary } from "../ports/scenario-store.js";
import type { SanctionedException } from "../domain/card-lifecycle.js";
import { buildLegality, type CampaignLegality } from "../runtime/card-verifier.js";
import type { AdaptMember } from "../runtime/prep-coordinator.js";
import { resourcesView } from "../runtime/house-mechanics.js";
import { ruleSystem } from "../rules/index.js";
import type { Db } from "../adapters/store/sqlite/db.js";
import {
  SqliteCampaignMetaStore,
  SqliteCampaignScenarioStore,
  SqliteCampaignStore,
  SqliteCardStore,
  SqliteExceptionStore,
  SqlitePauseStore,
  SqliteRecollectionStore,
  SqliteResourceStore,
  SqliteRosterStore,
  SqliteSoulStore,
} from "../adapters/store/sqlite/campaign-stores.js";
import { roomOf, type Speaker } from "../adapters/web/scene-hub.js";
import type { CampaignState, MemoryView, ScenarioView } from "../adapters/web/protocol.js";

/**
 * campaign-instance.ts — one campaign, one instance (ADR-0020, ADR-0018 #113).
 *
 * A campaign is everything the library keeps under its id — its setup (copied
 * from its book), owner and title, roster, souls and cards, exceptions, its
 * copy of the book's version, the ledger, the adaptation — plus, while its
 * table runs, the referee. The rules that read them live here as the
 * instance's methods (the table view, the scenario view, who sees which
 * scene, the party the adaptation reads, card legality, who a player is at
 * the table). The composition root opens instances and wires them; it no
 * longer assembles campaigns itself.
 *
 * Live runtime stays keyed by room where it already is (dispatcher, pause,
 * check sessions); an instance asks it whether its table is started/paused.
 */
export interface CampaignInstanceDeps {
  readonly db: Db;
  readonly library: ScenarioLibrary;
  /** Copy the chosen version of the book in (the prep coordinator). */
  readonly copyBook: (campaign: CampaignId, book: LibraryEntry) => void;
  /** Is this room's table running / held for the night? */
  readonly isStarted: (room: string) => boolean;
  readonly isPaused: (room: string) => boolean;
  /** Rooms that have a record (the scene list is the ones that do). */
  readonly rooms: () => readonly string[];
  /** A player's name outside any campaign (their profile). */
  readonly playerName: (player: string) => string;
  readonly newId: () => string;
}

export interface CampaignInstance {
  readonly id: CampaignId;
  setup(): CampaignSetup | undefined;
  meta(): CampaignMeta | undefined;
  roster(): readonly RosterEntry[];
  exceptions(): readonly SanctionedException[];
  isOwner(player: string): boolean;
  /** Owner or seated: it is one of this player's campaigns. */
  isMember(player: string): boolean;
  /** Who a player is at this table: their seated card's name, else their own. */
  speaker(player: string): Speaker;
  /** The legality the card verifier adjudicates against (#35). */
  legality(): CampaignLegality;
  /** #95 — the table as the adaptation reads it: every approved seat's card. */
  party(): AdaptMember[];
  /** The scenes with a record this player may follow (main first). */
  scenes(player: string): string[];
  /** #116 — may this player follow this scene (card rooms aside)? */
  canSee(scene: string, player: string): boolean;
  /** ADR-0022 #147 — the table has opened once (开场): its 村规 are locked. */
  rulesLocked(): boolean;
  /** Record the table's first 开场 (what locks its 村规, across restarts). */
  markStarted(): void;
  /** Replace the enabled 村规 (copies; the caller checked the lock). */
  setHouseRules(rules: readonly CampaignHouseRule[]): void;
  /** The table panel's view, for this player; undefined = no such campaign. */
  state(player: string): CampaignState | undefined;
  /** #100 — the whole scenario, for a spoiler owner; "blind" = not theirs. */
  scenarioView(player: string): ScenarioView | "blind" | undefined;
  /** #155 — the NPCs' recollections, for the owner only; "blind" = not theirs. */
  memoriesView(player: string): MemoryView[] | "blind" | undefined;
  /** The running table's referee (scene membership lives there). */
  referee: Referee | undefined;
}

export function createCampaignInstances(deps: CampaignInstanceDeps) {
  const { db } = deps;
  // The per-campaign stores, shared by every instance (each call is keyed).
  const stores = {
    setups: new SqliteCampaignStore(db),
    metas: new SqliteCampaignMetaStore(db),
    rosters: new SqliteRosterStore(db),
    exceptions: new SqliteExceptionStore(db),
    scenarios: new SqliteCampaignScenarioStore(db),
    // ADR-0022 #140 — what each character holds under the 机制村规.
    resources: new SqliteResourceStore(db),
    souls: (c: CampaignId) => new SqliteSoulStore(db, c),
    // ADR-0023 — what each agent-played character remembers.
    recollections: new SqliteRecollectionStore(db),
    pauses: new SqlitePauseStore(db),
    cards: (c: CampaignId) => new SqliteCardStore(db, c),
  };
  const cache = new Map<CampaignId, CampaignInstance>();

  const make = (id: CampaignId): CampaignInstance => {
    const main = roomOf(id, "main");
    const members = (scene: string) =>
      self.referee?.snapshot().sceneMembership[sceneId(scene)] ?? [];
    const self: CampaignInstance = {
      id,
      referee: undefined,
      setup: () => stores.setups.get(id),
      meta: () => stores.metas.get(id),
      roster: () => stores.rosters.get(id) ?? [],
      exceptions: () => stores.exceptions.list(id),
      rulesLocked: () => deps.isStarted(main) || self.meta()?.startedAt !== undefined,
      markStarted: () => {
        const meta = self.meta();
        if (meta && meta.startedAt === undefined)
          stores.metas.set(id, { ...meta, startedAt: new Date().toISOString() });
      },
      setHouseRules: (rules) => {
        const setup = self.setup();
        if (setup === undefined) return;
        // None enabled reads as an old setup: no key at all.
        const { houseRules: _, ...rest } = setup;
        stores.setups.set(id, rules.length > 0 ? { ...rest, houseRules: rules } : rest);
      },
      isOwner: (player) => stores.metas.get(id)?.ownerId === player,
      isMember: (player) =>
        self.isOwner(player) || self.roster().some((e) => e.actorId === actorId(player)),
      speaker: (player) => ({
        actorId: actorId(player),
        name: stores.souls(id).load(actorId(player))?.personaCore.name ?? deps.playerName(player),
        kind: "human",
      }),
      legality: () => {
        const setup = self.setup();
        const exceptions = self.exceptions();
        return setup === undefined
          ? { bespokeRules: {}, exceptions }
          : buildLegality(setup, exceptions);
      },
      party: () => {
        const souls = stores.souls(id);
        const cards = stores.cards(id);
        return self
          .roster()
          .filter((e) => e.approved)
          .flatMap((e) => {
            const soul = souls.load(e.actorId);
            if (!soul) return [];
            const sheet = cards.read(e.actorId);
            const p = soul.personaCore;
            return [
              {
                actorId: e.actorId,
                name: p.name,
                human: e.kind === "human",
                ...(p.background && { background: p.background }),
                temperament: p.temperament,
                goals: p.goals,
                sheet: sheet ? ruleSystem(sheet.system).sheet.strengths(sheet) : [],
              },
            ];
          });
      },
      // ADR-0005 — a scene is who sees it: one with no declared members is the
      // open table.
      canSee: (scene, player) => {
        if (scene === "main") return true;
        const m = members(scene);
        return m.length === 0 || m.includes(actorId(player));
      },
      scenes: (player) => {
        const prefix = `${id}/`;
        const seen = deps
          .rooms()
          .filter((r) => r.startsWith(prefix))
          .map((r) => r.slice(prefix.length))
          .filter((s) => !s.startsWith("card-") && s !== "main")
          .filter((s) => self.canSee(s, player));
        return ["main", ...seen];
      },
      state: (player) => {
        const setup = self.setup();
        if (setup === undefined) return undefined;
        const meta = self.meta();
        const souls = stores.souls(id);
        const prep = stores.scenarios.status(id);
        const roster = self.roster();
        const seats = roster.map((e) => ({
          actorId: e.actorId,
          name:
            souls.load(e.actorId)?.personaCore.name ??
            (e.kind === "human" ? deps.playerName(e.actorId) : e.actorId),
        }));
        const resources = resourcesView(setup.houseRules, stores.resources.get(id), seats);
        return {
          id,
          title: meta?.title ?? id,
          system: setup.system,
          ...(prep && { prep }),
          spoiler: meta?.spoiler === true,
          me: player,
          isOwner: self.isOwner(player),
          seated: roster.some((e) => e.actorId === player),
          started: deps.isStarted(main),
          paused: deps.isPaused(main),
          scenes: self.scenes(player),
          roster: roster.map((e, i) => {
            // #157 — the running table's 体力 (STATUS_LABEL: 重伤 / 濒死 / 死亡 …).
            const v = self.referee?.vitalsOf(e.actorId);
            return {
              actorId: e.actorId,
              name: seats[i]!.name,
              kind: e.kind === "ai" ? ("ai" as const) : ("human" as const),
              approved: e.approved,
              ...(v && { vitals: { hp: v.hp, max: v.max, status: STATUS_LABEL[v.status] } }),
            };
          }),
          exceptions: self.exceptions(),
          houseRules: (setup.houseRules ?? []).map((r) => ({
            id: r.id,
            label: r.label,
            version: r.version,
          })),
          rulesLocked: self.rulesLocked(),
          ...(resources && { resources }),
        };
      },
      memoriesView: (player) => {
        const meta = self.meta();
        if (meta === undefined) return undefined;
        if (meta.ownerId !== player) return "blind";
        // The record the cites point into: the live table's, else the saved one.
        const log = self.referee?.fullLog() ?? stores.pauses.load(id)?.sceneLog ?? [];
        const npcs = stores.scenarios.scenario(id)?.npcs ?? [];
        const souls = stores.souls(id);
        const nameOf = (a: string) =>
          a === "aidm"
            ? "地下城主"
            : (souls.load(actorId(a))?.personaCore.name ?? npcs.find((n) => n.id === a)?.name ?? a);
        return stores.recollections.list(id).map(({ actor, recollection }) => ({
          actorId: actor,
          name: nameOf(actor),
          ...(recollection.sealed && { sealed: true as const }),
          entries: recollection.entries.map((e) => ({
            kind: e.kind,
            text: e.text,
            ...(e.source !== undefined && { source: e.source }),
            ...(e.confidence !== undefined && { confidence: e.confidence }),
            cites: e.cites.map((seq) => {
              const p = log[seq];
              return p ? { seq, speaker: nameOf(p.actorId), prose: p.prose } : { seq };
            }),
          })),
        }));
      },
      scenarioView: (player) => {
        const scenario = stores.scenarios.scenario(id);
        if (!scenario) return undefined;
        const meta = self.meta();
        if (meta?.ownerId !== player || !meta.spoiler) return "blind";
        const st = stores.scenarios.status(id);
        const report =
          st?.state === "ready" ? deps.library.get(st.from, st.version)?.report : undefined;
        return {
          scenario,
          ledger: stores.scenarios.ledger(id) ?? EMPTY_LEDGER,
          ...(report && { report }),
        };
      },
    };
    return self;
  };

  /** A campaign's instance (made once, then the same one). */
  const get = (id: CampaignId): CampaignInstance | undefined => {
    const hit = cache.get(id);
    if (hit) return hit;
    if (stores.setups.get(id) === undefined) return undefined;
    const made = make(id);
    cache.set(id, made);
    return made;
  };

  /**
   * ADR-0020 #136 — a campaign opened from a book: the book's system and
   * setting, the opener owns it and is seated, and the chosen version is
   * copied in (the campaign keeps it). ADR-0022 #147 — with the 村规 the
   * opener enabled, as copied (checked by the caller).
   */
  const open = (
    owner: string,
    book: LibraryEntry,
    houseRules: readonly CampaignHouseRule[] = [],
  ): CampaignInstance => {
    const id = campaignId(deps.newId());
    stores.setups.set(id, {
      system: book.system,
      tone: book.scenario.tone,
      ...(book.setting.era !== undefined && { era: book.setting.era }),
      ...(book.setting.levelBand !== undefined && { levelBand: book.setting.levelBand }),
      ...(houseRules.length > 0 && { houseRules }),
    });
    stores.metas.set(id, { ownerId: owner, title: book.title });
    stores.rosters.set(id, [{ actorId: actorId(owner), kind: "human", approved: false }]);
    deps.copyBook(id, book);
    return get(id)!;
  };

  /** 「我在跑的团」: the ones this player owns or sits in. */
  const forPlayer = (player: string): CampaignInstance[] =>
    stores.setups
      .list()
      .map((id) => get(id))
      .filter((c): c is CampaignInstance => c !== undefined && c.isMember(player));

  return { stores, open, get, forPlayer };
}

export type CampaignInstances = ReturnType<typeof createCampaignInstances>;
