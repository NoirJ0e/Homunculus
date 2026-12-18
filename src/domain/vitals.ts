/**
 * 体力与状态 (vitals) — how hurt a character is (ADR-0023 #157). The engine
 * keeps it and judges death by the campaign's rule system; the DM only says
 * what hit whom. The sheet itself stays read-only (ADR-0001/0002).
 */
export type VitalStatus = "ok" | "major-wound" | "unconscious" | "dying" | "dead";

export interface Vitals {
  readonly hp: number;
  readonly max: number;
  readonly status: VitalStatus;
}

/** One blow, judged: where it leaves them, and what the DM does now. */
export interface Hurt {
  readonly vitals: Vitals;
  readonly note: string;
}

/** How a status reads on the page and to the DM. */
export const STATUS_LABEL: Record<VitalStatus, string> = {
  ok: "",
  "major-wound": "重伤",
  unconscious: "昏迷",
  dying: "濒死",
  dead: "死亡",
};
