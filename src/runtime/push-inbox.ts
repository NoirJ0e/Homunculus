import type { ActorId, SceneId } from "../domain/ids.js";
import type { HumanInboxPort, HumanTurn } from "../ports/human-inbox.js";

/**
 * push-inbox.ts — the per-room HumanInboxPort the substrate PUSHES into.
 *
 * The engine PULLS: inside `await_actors` the referee calls `poll(actor, scene)`
 * and blocks on the returned promise (the ADR-0003 infinite hold). Human turns
 * arrive by PUSH (a POSTed message, a roll button). This adapter bridges the
 * two: a delivered turn resolves a waiting poll, or is buffered if no poll waits
 * yet (a fast human is never dropped).
 *
 * One room = one AIDM = one human seat in v1, so it is single-queue: it ignores
 * the `scene` argument (the room already scopes it).
 */
export class PushInbox implements HumanInboxPort {
  private readonly buffer: HumanTurn[] = [];
  private waiter: ((turn: HumanTurn) => void) | undefined;
  private waitingIn: SceneId | undefined;

  /**
   * @param onAwaiting fired with the actor when a poll starts BLOCKING (the table
   *   is now waiting on them) and with `undefined` when that wait resolves — the
   *   Web substrate's "waiting on whom" signal (ADR-0014). Not fired when a
   *   buffered turn answers the poll immediately. `scene` is where the poll waits
   *   (the clear names the same scene), so the page shows it there (#68).
   */
  constructor(private readonly onAwaiting?: (actor: ActorId | undefined, scene: SceneId) => void) {}

  /** Resolve a waiting poll with this turn, or buffer it for the next poll. */
  deliverTurn(turn: HumanTurn): void {
    if (this.waiter) {
      const resolve = this.waiter;
      this.waiter = undefined;
      if (this.waitingIn !== undefined) this.onAwaiting?.(undefined, this.waitingIn);
      resolve(turn);
      return;
    }
    this.buffer.push(turn);
  }

  async poll(actor: ActorId, scene: SceneId): Promise<HumanTurn | undefined> {
    const buffered = this.buffer.shift();
    if (buffered !== undefined) return buffered;
    this.waitingIn = scene;
    this.onAwaiting?.(actor, scene);
    // Block until the next delivered turn (the ADR-0003 hold).
    return new Promise<HumanTurn>((resolve) => {
      this.waiter = resolve;
    });
  }
}
