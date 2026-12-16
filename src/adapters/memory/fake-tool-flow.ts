import type { ActorId, SceneId } from "../../domain/ids.js";
import type { NominateResult, Referee } from "../../engine/referee.js";

/**
 * A scripted DM tool-call flow — the FakeAgent for the DM side (ADR-0009). We
 * script *which engine tool the model called this step* and run the steps in
 * order against the {@link Referee}, deterministically — the same tools the
 * live DM has (narrate, nominate; #123: the retired await_actors is gone).
 *
 * The DM is a self-driving loop in production, so a nominate that holds (a
 * silent human) blocks it: the flow stops there — later steps do NOT run —
 * and the held receipt carries the serializable pause.
 */
export type DmStep =
  | { readonly tool: "narrate"; readonly sceneId: SceneId; readonly prose: string }
  | {
      readonly tool: "nominate";
      readonly sceneId: SceneId;
      readonly actor: ActorId;
      readonly desc?: string;
    };

export interface DmToolFlowResult {
  /** True iff a nominate held (the DM loop is blocked / paused). */
  readonly suspended: boolean;
  /** Every nominate receipt, in the order the steps ran. */
  readonly receipts: readonly NominateResult[];
  /** How many scripted steps actually executed before any suspension. */
  readonly executed: number;
}

export async function runDmToolFlow(
  referee: Referee,
  steps: readonly DmStep[],
): Promise<DmToolFlowResult> {
  const receipts: NominateResult[] = [];
  let executed = 0;
  for (const step of steps) {
    executed += 1;
    if (step.tool === "narrate") {
      await referee.narrate(step.sceneId, step.prose);
      continue;
    }
    const r = await referee.nominate(step.sceneId, step.actor, step.desc);
    receipts.push(r);
    if (r.kind === "held") return { suspended: true, receipts, executed };
  }
  return { suspended: false, receipts, executed };
}
