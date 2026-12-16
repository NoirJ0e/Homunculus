import { actorId, type ActorId, type SceneId } from "../domain/ids.js";
import type { Scenario } from "../domain/scenario.js";
import { npcActorBrief, unsummonable, type Ledger } from "../domain/scenario-ledger.js";
import type { NpcPort } from "../ports/npc.js";
import type { SubstratePort } from "../ports/substrate.js";

/**
 * scenario-cast.ts — the scenario's key characters, each played by their own
 * agent (ADR-0018). The DM calls one on stage, nominates them like anyone at
 * the table, and sends them off; a minor character it keeps voicing itself.
 *
 * Agents are made on first use and read the actor's card fresh on every
 * turn, so what the DM improvised about them since (note_fact) is in it, and
 * a character who died plays nothing.
 */
export interface ScenarioCastDeps {
  readonly scenario: () => Scenario | undefined;
  readonly ledger: () => Ledger;
  /** The table's engine: who is on stage, and where. */
  readonly stage: {
    summon(scene: SceneId, actor: ActorId): { ok: true } | { ok: false; reason: string };
    /** The scene they left, or undefined if they weren't on stage. */
    dismiss(actor: ActorId): SceneId | undefined;
    guestsIn(scene: SceneId): readonly ActorId[];
  };
  readonly substrate: SubstratePort;
  /** One agent seat, whose persona is read fresh each turn (undefined = gone). */
  readonly makeActor: (label: string, persona: () => string | undefined) => NpcPort;
}

export interface ScenarioCast {
  /** The port playing a key character (the engine asks only for guests). */
  npcFor(actor: ActorId): NpcPort | undefined;
  summon(scene: SceneId, id: string): { ok: boolean; text: string };
  dismiss(id: string): { ok: boolean; text: string };
  /** They died (lose_carrier): off stage if they were on it. */
  retire(id: string): void;
}

export function createScenarioCast(deps: ScenarioCastDeps): ScenarioCast {
  const ports = new Map<string, NpcPort>();
  const nameOf = (id: string) => deps.scenario()?.npcs.find((n) => n.id === id)?.name ?? id;
  const showPresence = (scene: SceneId) =>
    deps.substrate.presence?.(
      scene,
      deps.stage.guestsIn(scene).map((a) => ({ actorId: a, name: nameOf(a), kind: "ai" as const })),
    );
  return {
    npcFor(actor) {
      const s = deps.scenario();
      if (!s || unsummonable(s, deps.ledger(), actor) !== undefined) return undefined;
      let port = ports.get(actor);
      if (!port) {
        port = deps.makeActor(`npc:${nameOf(actor)}`, () => {
          const now = deps.scenario();
          return now && npcActorBrief(now, actor, deps.ledger());
        });
        ports.set(actor, port);
      }
      return port;
    },
    summon(scene, id) {
      const s = deps.scenario();
      if (!s) return { ok: false, text: "这个团没有团本。" };
      const no = unsummonable(s, deps.ledger(), id);
      if (no) return { ok: false, text: no };
      const r = deps.stage.summon(scene, actorId(id));
      if (!r.ok) return { ok: false, text: r.reason };
      deps.substrate.addSpeaker?.({ actorId: actorId(id), name: nameOf(id), kind: "ai" });
      showPresence(scene);
      return {
        ok: true,
        text: `「${nameOf(id)}」到场了（${scene}）。用 nominate(${id}) 让这个人物开口——台词由人物自己的扮演者说，你不要代说；不占每轮的点名名额。离开时用 dismiss_npc。`,
      };
    },
    dismiss(id) {
      const left = deps.stage.dismiss(actorId(id));
      if (left === undefined) return { ok: false, text: `「${nameOf(id)}」不在场。` };
      showPresence(left);
      return { ok: true, text: `「${nameOf(id)}」离场了。` };
    },
    retire(id) {
      const left = deps.stage.dismiss(actorId(id));
      if (left !== undefined) showPresence(left);
    },
  };
}
