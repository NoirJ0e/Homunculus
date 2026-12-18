import type { Hurt, Vitals } from "../../domain/vitals.js";
import type { VitalsModule } from "../types.js";

/**
 * CoC7 体力 and death (ADR-0023 #157), by the book:
 *
 *   - max HP = (体质 + 体型) / 10, rounded down;
 *   - one blow of half max HP or more is a 重伤 (major wound): a 体质 check,
 *     or they black out;
 *   - HP at 0: with a major wound they are 濒死 (dying) — a 体质 check every
 *     round, failing it kills — until 急救 / 医学 stabilizes them (back to
 *     1 HP); without one they are only unconscious;
 *   - one blow of more than max HP kills outright.
 */
export const coc7Vitals: VitalsModule = {
  maxHp(sheet) {
    if (sheet.system !== "coc7") return undefined;
    const con = sheet.attributes?.["体质"];
    const siz = sheet.attributes?.["体型"];
    return con === undefined || siz === undefined ? undefined : Math.floor((con + siz) / 10);
  },

  hurt(v: Vitals, amount: number): Hurt {
    if (v.status === "dead") return { vitals: v, note: "已经死了。" };
    if (amount > v.max)
      return {
        vitals: { ...v, hp: 0, status: "dead" },
        note: `一击 ${amount} 点，超过体力上限 ${v.max}：当场死亡。`,
      };
    const major = amount * 2 >= v.max;
    const hp = Math.max(0, v.hp - amount);
    const wounded = major || v.status === "major-wound" || v.status === "dying";
    if (hp === 0 && wounded)
      return {
        vitals: { ...v, hp: 0, status: "dying" },
        note: `体力归零且有重伤：濒死。每轮 call_check 他的体质，失败就死；有人急救或医学检定成功后调 stabilize 稳住他。`,
      };
    if (hp === 0)
      return {
        vitals: { ...v, hp: 0, status: "unconscious" },
        note: "体力归零，没有重伤：昏迷，不会死。",
      };
    if (major)
      return {
        vitals: { ...v, hp, status: "major-wound" },
        note: `一击 ${amount} 点，达到体力上限一半：重伤。叫他一次体质检定，失败当场昏迷。`,
      };
    return { vitals: { ...v, hp }, note: `受伤 ${amount} 点。` };
  },

  stabilize: (v) => (v.status === "dying" ? { ...v, hp: 1, status: "major-wound" } : v),

  dyingCheck: "体质",
};
