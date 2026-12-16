import type { ActorId, SceneId } from "../domain/ids.js";
import type { HumanInboxPort, HumanTurn } from "../ports/human-inbox.js";

/**
 * push-inbox.ts — the per-room HumanInboxPort the substrate PUSHES into.
 *
 * The engine PULLS: inside `nominate` the referee calls `poll(actor, scene)`
 * and blocks on the returned promise (the ADR-0003 infinite hold). Human turns
 * arrive by PUSH (a POSTed message, a roll button). This adapter bridges the
 * two: a delivered turn resolves a waiting poll, or is buffered if no poll waits
 * yet (a fast human is never dropped).
 *
 * Several humans may sit at one table (#115): each has their own queue, so
 * one player's line never answers another's wait. A turn that names no
 * sender (a single-player caller, a script) goes to whoever is waiting, or
 * to a shared queue the next poll takes from — the single-seat behaviour.
 * It ignores the `scene` argument (the room already scopes it).
 */
export class PushInbox implements HumanInboxPort {
  private readonly buffers = new Map<ActorId, HumanTurn[]>();
  private readonly shared: HumanTurn[] = [];
  private waiting:
    | { readonly actor: ActorId; readonly scene: SceneId; readonly resolve: (t: HumanTurn) => void }
    | undefined;

  /**
   * @param onAwaiting fired with the actor when a poll starts BLOCKING (the table
   *   is now waiting on them) and with `undefined` when that wait resolves — the
   *   Web substrate's "waiting on whom" signal (ADR-0014). Not fired when a
   *   buffered turn answers the poll immediately. `scene` is where the poll waits
   *   (the clear names the same scene), so the page shows it there (#68).
   */
  constructor(private readonly onAwaiting?: (actor: ActorId | undefined, scene: SceneId) => void) {}

  /** Resolve that player's waiting poll with this turn, or keep it for their
   *  next poll. `from` absent → whoever is waiting (single-seat callers). */
  deliverTurn(turn: HumanTurn, from?: ActorId): void {
    const w = this.waiting;
    if (w && (from === undefined || from === w.actor)) {
      this.waiting = undefined;
      this.onAwaiting?.(undefined, w.scene);
      w.resolve(turn);
      return;
    }
    if (from === undefined) {
      this.shared.push(turn);
      return;
    }
    const q = this.buffers.get(from) ?? [];
    q.push(turn);
    this.buffers.set(from, q);
  }

  async poll(actor: ActorId, scene: SceneId): Promise<HumanTurn | undefined> {
    const buffered = this.buffers.get(actor)?.shift() ?? this.shared.shift();
    if (buffered !== undefined) return buffered;
    this.onAwaiting?.(actor, scene);
    // Block until this player's next turn (the ADR-0003 hold).
    return new Promise<HumanTurn>((resolve) => {
      this.waiting = { actor, scene, resolve };
    });
  }
}
