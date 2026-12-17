/**
 * #131 — each rule system's sheet module (ADR-0019 卡面). The standard card
 * and the archetype presets carry the structure the BCDice judge needs (#43,
 * #47) and only their own system's fields; presets never cross systems; an
 * old card off disk reads back as its system's sheet; one summary renders a
 * card for everyone who shows it.
 */
import { describe, expect, test } from "vite-plus/test";
import { coc7Sheet } from "../../src/rules/coc7/sheet.js";
import { dnd5eSheet } from "../../src/rules/dnd5e/sheet.js";
import { RULE_SYSTEMS, readSheet, ruleSystem } from "../../src/rules/index.js";
import { findPresetArchetype, genesisFullAuto } from "../../src/genesis/soul-genesis.js";
import { actorId } from "../../src/domain/ids.js";
import { createSoul } from "../../src/domain/soul.js";
import type { VaultCard } from "../../src/ports/card-vault.js";
import { renderCard } from "../../src/adapters/agent-sdk/card-verifier-prompt.js";
import { describeVaultCard } from "../../src/runtime/commands/seat-card-handler.js";
import { vaultCardView } from "../../src/adapters/web/card-view.js";
import { buildAdaptPrompt } from "../../src/adapters/agent-sdk/adapt-prompt.js";

const COC7_ATTRS = ["力量", "体质", "体型", "敏捷", "外貌", "智力", "意志", "教育"];
const DND5E_ABILITIES = ["力量", "敏捷", "体质", "智力", "感知", "魅力"];

describe("the standard card", () => {
  test("CoC7: occupation, eight characteristics, skill% and sanity — no D&D fields", () => {
    const s = coc7Sheet.defaultSheet();
    expect(s.system).toBe("coc7");
    expect(s.occupation).toBeTruthy();
    for (const a of COC7_ATTRS) expect(s.attributes?.[a]).toBeGreaterThan(0);
    expect(Object.keys(s.skills).length).toBeGreaterThan(0);
    for (const v of Object.values(s.skills)) expect(v).toBeGreaterThan(0);
    expect(s.sanity).toBeGreaterThan(0);
    for (const k of ["race", "characterClass", "level", "proficiencies"])
      expect(s).not.toHaveProperty(k);
  });

  test("D&D5e: race, class, level, six abilities and proficiencies — no CoC fields", () => {
    const s = dnd5eSheet.defaultSheet();
    expect(s.system).toBe("dnd5e");
    expect(s.race).toBeTruthy();
    expect(s.characterClass).toBeTruthy();
    expect(s.level).toBeGreaterThanOrEqual(1);
    for (const a of DND5E_ABILITIES) expect(s.attributes?.[a]).toBeGreaterThan(0);
    expect(s.proficiencies?.length).toBeGreaterThan(0);
    for (const k of ["occupation", "sanity", "luck", "skills"]) expect(s).not.toHaveProperty(k);
  });
});

/**
 * #47 — the default archetype is the system's: a CoC7 campaign's empty seat
 * is an investigator, NOT the D&D fighter (a 1920s 克苏鲁 团长出「AI 战士」).
 */
describe("archetypes", () => {
  test("default archetype per system; its preset IS the standard card", () => {
    expect(coc7Sheet.defaultArchetype).toBe("调查员");
    expect(dnd5eSheet.defaultArchetype).toBe("战士");
    for (const { sheet } of RULE_SYSTEMS)
      expect(sheet.presets[sheet.defaultArchetype]).toBe(sheet.defaultSheet());
  });

  test("every preset is its own system's, with a persona under the same name", () => {
    for (const { id, sheet } of RULE_SYSTEMS) {
      for (const p of Object.values(sheet.presets)) expect(p.system).toBe(id);
      expect(Object.keys(sheet.personaPresets).sort()).toEqual(Object.keys(sheet.presets).sort());
    }
  });

  test("the archetype shapes the check-driving fields (a 医生 rolls 医学)", () => {
    const investigator = coc7Sheet.presets["调查员"]!;
    const doctor = coc7Sheet.presets["医生"]!;
    expect(doctor.occupation).not.toBe(investigator.occupation);
    expect(doctor.skills).not.toEqual(investigator.skills);

    const fighter = dnd5eSheet.presets["战士"]!;
    const wizard = dnd5eSheet.presets["法师"]!;
    expect(fighter.characterClass).not.toBe(wizard.characterClass);
    expect(fighter.attributes?.["力量"]).not.toBe(wizard.attributes?.["力量"]);
    expect(fighter.attributes?.["智力"]).not.toBe(wizard.attributes?.["智力"]);
    expect(fighter.proficiencies).not.toEqual(wizard.proficiencies);
  });

  test("presets don't cross systems: a D&D table asking for 「医生」 doesn't get CoC's doctor", () => {
    expect(findPresetArchetype("我想要个医生", "coc7")).toBe("医生");
    expect(findPresetArchetype("我想要个医生", "dnd5e")).toBeUndefined();
    expect(findPresetArchetype("来个法师", "coc7")).toBeUndefined();
    expect(findPresetArchetype("来个法师", "dnd5e")).toBe("法师");
    // …nor its persona: the D&D seat falls back to the generic one.
    const doctor = genesisFullAuto(actorId("a"), "医生", "coc7").personaCore.name;
    expect(genesisFullAuto(actorId("b"), "医生", "dnd5e").personaCore.name).not.toBe(doctor);
    expect(ruleSystem("dnd5e").sheet.presets["医生"]).toBeUndefined();
  });
});

describe("reading a card off disk", () => {
  test("an old `{system, skills}` CoC7 card reads back as a CoC7 sheet", () => {
    expect(readSheet({ system: "coc7", skills: { 侦查: 60 } })).toEqual({
      system: "coc7",
      skills: { 侦查: 60 },
    });
  });

  test("a full CoC7 card keeps its fields; D&D fields and junk are dropped", () => {
    const card = {
      system: "coc7",
      occupation: "记者",
      attributes: { 力量: 50, 体质: "高" },
      skills: { 侦查: 60 },
      sanity: 55,
      luck: 45,
      race: "精灵",
    };
    expect(readSheet(card)).toEqual({
      system: "coc7",
      occupation: "记者",
      attributes: { 力量: 50 },
      skills: { 侦查: 60 },
      sanity: 55,
      luck: 45,
    });
  });

  test("a D&D5e card — including an old one with an empty `skills` — reads as a D&D5e sheet", () => {
    const card = {
      system: "dnd5e",
      skills: {},
      race: "半精灵",
      characterClass: "游侠",
      level: 3,
      attributes: { 力量: 12, 敏捷: 15 },
      proficiencies: ["求生", "察觉"],
      modifiers: { 察觉: 4 },
    };
    expect(readSheet(card)).toEqual({
      system: "dnd5e",
      race: "半精灵",
      characterClass: "游侠",
      level: 3,
      attributes: { 力量: 12, 敏捷: 15 },
      proficiencies: ["求生", "察觉"],
      modifiers: { 察觉: 4 },
    });
  });

  test("not a sheet of a known system → undefined; no system → the default system's", () => {
    expect(readSheet({ system: "pathfinder", skills: {} })).toBeUndefined();
    expect(readSheet("nope")).toBeUndefined();
    expect(readSheet({ skills: { 侦查: 30 } })).toEqual({ system: "coc7", skills: { 侦查: 30 } });
  });
});

describe("summary", () => {
  test("CoC7: occupation, characteristics, sanity/luck, skills", () => {
    expect(
      coc7Sheet.summary({
        system: "coc7",
        occupation: "记者",
        attributes: { 力量: 50, 体质: 45 },
        skills: { 侦查: 60, 话术: 65 },
        sanity: 55,
        luck: 45,
      }),
    ).toEqual([
      "职业：记者",
      "属性：力量 50、体质 45",
      "理智 55、幸运 45",
      "技能：侦查 60、话术 65",
    ]);
    expect(coc7Sheet.summary({ system: "coc7", skills: {} })).toEqual([
      "职业：未写",
      "属性：未写",
      "技能：无",
    ]);
    expect(coc7Sheet.headline({ system: "coc7", occupation: "记者", skills: {} })).toBe("记者");
  });

  test("D&D5e: race, class, level, abilities, proficiencies", () => {
    const s = dnd5eSheet.presets["游侠"]!;
    expect(dnd5eSheet.summary(s)).toEqual([
      "种族：人类",
      "职业：游侠",
      "等级：1",
      "属性：力量 12、敏捷 15、体质 14、智力 8、感知 13、魅力 10",
      "熟练项：力量豁免、敏捷豁免、求生、察觉",
    ]);
    expect(dnd5eSheet.headline(s)).toBe("人类 游侠 1 级");
  });
});

/** #131 — one rendering of a sheet: the verifier, the seat assistant, the
 *  vault page and the adaptation roster all show the system's summary. */
test("the verifier, the seat, the vault and the adaptation roster show the same summary", () => {
  const sheet = coc7Sheet.presets["记者"]!;
  const soul = createSoul(actorId("p"), { name: "林默", temperament: "沉默", goals: ["找到弟弟"] });
  const card: VaultCard = { id: "v1", system: "coc7", createdAt: "2026-12-17", soul, sheet };
  const summary = coc7Sheet.summary(sheet);
  expect(summary.length).toBeGreaterThan(0);

  const contains = (text: string) => {
    for (const line of summary) expect(text).toContain(line);
  };
  contains(renderCard({ soul, sheet }));
  contains(describeVaultCard(card));
  expect(vaultCardView(card)).toMatchObject({ headline: "记者", summary });
  contains(
    buildAdaptPrompt(
      "coc7",
      [{ actorId: "p", name: "林默", human: true, temperament: "沉默", goals: [], sheet: summary }],
      ["p"],
    ),
  );
});

describe("strengths — what the adaptation reads", () => {
  test("CoC: the occupation and skills of 50+ only; D&D: what they are and their proficiencies", () => {
    expect(
      ruleSystem("coc7").sheet.strengths({
        system: "coc7",
        occupation: "记者",
        skills: { 侦查: 60, 图书馆使用: 50, 潜行: 20 },
      }),
    ).toEqual(["职业：记者", "擅长：侦查 60、图书馆使用 50"]);
    expect(ruleSystem("coc7").sheet.strengths({ system: "coc7", skills: { 潜行: 20 } })).toEqual([
      "擅长：无",
    ]);
    expect(
      ruleSystem("dnd5e").sheet.strengths({
        system: "dnd5e",
        race: "半精灵",
        characterClass: "游侠",
        level: 3,
        proficiencies: ["察觉", "隐匿"],
      }),
    ).toEqual(["是：半精灵 游侠 3 级", "熟练：察觉、隐匿"]);
  });
});
