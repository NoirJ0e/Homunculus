import { expect, test } from "vite-plus/test";
import { ForcedDice } from "../../scripts/eval/forced-dice.js";
import { FakeCardStore } from "../../src/adapters/memory/fake-card-store.js";
import { actorId } from "../../src/domain/ids.js";

const A = actorId("investigator");
const cards = new FakeCardStore({ [A]: { system: "coc7", skills: { 侦查: 60, 恐吓: 40 } } });

/** #141/#142 — the bench hands the DM exactly the success level it asked for. */
test.each(["critical", "extreme", "hard", "regular", "fail", "fumble"])(
  "a forced %s is a genuine roll at that level",
  async (tier) => {
    const seen: string[] = [];
    const dice = new ForcedDice(cards, tier, (r) => seen.push(r.detail));
    for (const skill of ["侦查", "恐吓", "图书馆使用"]) {
      const r = await dice.roll({ actorId: A, skill });
      expect(r.tier).toBe(tier);
      expect(r.success).toBe(!["fail", "fumble"].includes(tier));
      expect(r.detail).toContain(skill);
    }
    expect(seen).toHaveLength(3);
  },
);

test("a level the card can't reach is refused, not faked", async () => {
  const low = new FakeCardStore({ [A]: { system: "coc7", skills: { 克苏鲁神话: 0 } } });
  await expect(
    new ForcedDice(low, "extreme").roll({ actorId: A, skill: "克苏鲁神话" }),
  ).rejects.toThrow(/extreme/);
});

test("#145: a forced critical on a chain is every roll of it", async () => {
  const r = await new ForcedDice(cards, "critical").roll({
    actorId: A,
    skill: "恐吓",
    difficulty: "critical:4",
  });
  expect(r.success).toBe(true);
  expect(r.detail).toContain("1 / 1 / 1 / 1");
});
