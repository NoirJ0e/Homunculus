import type { ActorId, SceneId } from "../domain/ids.js";
import type { HumanInboxPort, HumanTurn } from "../ports/human-inbox.js";
import type { GatewayMessage } from "../adapters/discord/message-events.js";
import { mapContentToTurn } from "../adapters/discord/message-mapping.js";

/**
 * push-inbox.ts — the per-channel HumanInboxPort the dispatcher PUSHES into
 * (ADR-0011 + the dispatcher↔engine reconciliation).
 *
 * The engine PULLS: inside `await_actors` the referee calls `poll(actor, scene)`
 * and blocks on the returned promise (the ADR-0003 infinite hold). But messages
 * arrive via the dispatcher's gateway PUSH — every in-channel message for an
 * AIDM channel is `deliver`ed here. This adapter bridges the two: a delivered
 * in-character turn resolves a waiting poll, or is buffered if no poll waits yet
 * (a fast human is never dropped).
 *
 * One channel = one AIDM = one human seat in v1, so this inbox is single-queue:
 * it ignores the `actor`/`scene` arguments (the channel already scopes them) and
 * keeps a single FIFO of pending turns + a single waiter. OOC (`(`-prefixed) is
 * skipped: never resolves, never buffers, never reaches the DM (ADR-0011 前缀表).
 */
export class PushInbox implements HumanInboxPort {
  private readonly buffer: HumanTurn[] = [];
  private waiter: ((turn: HumanTurn) => void) | undefined;

  /**
   * @param onAwaiting fired with the actor when a poll starts BLOCKING (the table
   *   is now waiting on them) and with `undefined` when that wait resolves — the
   *   Web substrate's "waiting on whom" signal (ADR-0014). Not fired when a
   *   buffered turn answers the poll immediately.
   */
  constructor(private readonly onAwaiting?: (actor: ActorId | undefined) => void) {}

  /** Feed a dispatched message. OOC is skipped; a real turn resolves/buffers. */
  deliver(message: GatewayMessage): void {
    const mapped = mapContentToTurn(message.content);
    if (mapped.kind === "ooc") return; // skip — not a turn (ADR-0011)
    this.deliverTurn(mapped);
  }

  /**
   * Inject a PRE-FORMED HumanTurn directly — no text mapping (ADR-0013). The
   * `/check` slash handler uses this to push `{kind:"roll", advantage?}` into the
   * waiting engine poll: the human declared HOW (advantage) on the control surface,
   * not as prose. Resolves a waiting poll, or buffers if no poll waits yet (parallel
   * to `deliver`, which maps a chat message's text first).
   */
  deliverTurn(turn: HumanTurn): void {
    if (this.waiter) {
      const resolve = this.waiter;
      this.waiter = undefined;
      this.onAwaiting?.(undefined);
      resolve(turn);
      return;
    }
    this.buffer.push(turn);
  }

  async poll(actor: ActorId, _scene: SceneId): Promise<HumanTurn | undefined> {
    const buffered = this.buffer.shift();
    if (buffered !== undefined) return buffered;
    this.onAwaiting?.(actor);
    // Block until the next delivered in-character turn (the ADR-0003 hold).
    return new Promise<HumanTurn>((resolve) => {
      this.waiter = resolve;
    });
  }
}
