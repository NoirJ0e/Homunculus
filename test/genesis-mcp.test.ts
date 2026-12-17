import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { genesisTools } from "../src/adapters/agent-sdk/genesis-mcp.js";
import type { CampaignStore } from "../src/ports/campaign-store.js";
import { FileCampaignStore } from "../src/adapters/store/file-campaign-store.js";
import type { CampaignId } from "../src/domain/ids.js";

/**
 * #32-seam — the concierge's genesis_campaign tool now persists the CampaignBible
 * via the file-backed {@link CampaignStore} PORT (not an in-memory Map), keyed by
 * campaign id, so the AIDM can read it back after a restart and narrate on-theme.
 * Headless: no SDK call, no discord.js; drive the tool handler directly against a
 * real temp-dir FileCampaignStore (cheap, proves the disk path).
 */
/** Run the tool; returns the campaign id it minted (via onCreated) + its text. */
async function callGenesis(store: CampaignStore, args: unknown) {
  let created: { id: CampaignId; premise: string } | undefined;
  const t = genesisTools(store, (id, seed) => (created = { id, premise: seed.premise })).find(
    (x) => x.name === "genesis_campaign",
  );
  if (!t) throw new Error("no genesis_campaign tool");
  const result = await t.handler(args as never, undefined as never);
  if (!created) throw new Error("onCreated not called");
  const text = result.content.map((c) => ("text" in c ? c.text : "")).join("");
  return { ...created, text };
}

let dataDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "homunculus-genesis-mcp-"));
});

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

describe("genesis_campaign MCP tool", () => {
  test("mints a fresh campaign id, persists the bible under it, reports it (ADR-0014)", async () => {
    const store: CampaignStore = new FileCampaignStore(dataDir);

    const { id, premise, text } = await callGenesis(store, {
      premise: "沉船湾海底的古老诅咒正在苏醒",
      tone: "克系恐怖",
      desiredClimax: "潜入沉船核心斩断诅咒之源",
      minLevel: 1,
      maxLevel: 5,
      system: "coc7",
    });

    expect(premise).toBe("沉船湾海底的古老诅咒正在苏醒");
    expect(text).toContain(id);
    const bible = store.get(id);
    expect(bible).toBeDefined();
    // The deterministic distiller embeds premise/tone/climax into the AIDM 底牌.
    expect(bible?.secretTruth).toContain("沉船湾海底的古老诅咒正在苏醒");
    expect(bible?.secretTruth).toContain("克系恐怖");
    // The NON-secret rule system is persisted so the verifier can enforce it.
    expect(bible?.system).toBe("coc7");
    // And derives a 3-act milestone skeleton.
    expect(bible?.milestones.length).toBe(3);
  });

  test("a FRESH store over the same dir reads the bible the tool wrote (restart semantics)", async () => {
    const { id } = await callGenesis(new FileCampaignStore(dataDir), {
      premise: "市集深处有一扇不该存在的门",
      tone: "都市怪谈",
      desiredClimax: "封印那扇门",
      minLevel: 1,
      maxLevel: 3,
      system: "dnd5e",
    });

    // Simulate a process restart: a brand-new instance reads from disk, not memory.
    const reloaded = new FileCampaignStore(dataDir).get(id);
    expect(reloaded).toBeDefined();
    expect(reloaded?.secretTruth).toContain("市集深处有一扇不该存在的门");
  });

  test("two campaigns get distinct ids; the store lists both (the lobby list)", async () => {
    const store = new FileCampaignStore(dataDir);
    const seed = { tone: "t", desiredClimax: "c", minLevel: 1, maxLevel: 3, system: "coc7" };
    const a = await callGenesis(store, { ...seed, premise: "甲" });
    const b = await callGenesis(store, { ...seed, premise: "乙" });
    expect(a.id).not.toBe(b.id);
    expect(new FileCampaignStore(dataDir).list().sort()).toEqual([a.id, b.id].sort());
  });

  test("exposes exactly list_scenarios and genesis_campaign (ADR-0017)", () => {
    const names = genesisTools(new FileCampaignStore(dataDir)).map((t) => t.name);
    expect(names).toEqual(["list_scenarios", "genesis_campaign"]);
  });
});

describe("#129 genesis fields come from the system", () => {
  const store = () => {
    const m = new Map<string, unknown>();
    return {
      get: (id: string) => m.get(id),
      set: (id: string, b: unknown) => void m.set(id, b),
      list: () => [...m.keys()],
    };
  };
  const call = async (args: Record<string, unknown>) => {
    const s = store();
    const t = genesisTools(s as never, () => {}).find((x) => x.name === "genesis_campaign")!;
    const r = await t.handler(
      { premise: "p", tone: "t", desiredClimax: "c", ...args } as never,
      undefined as never,
    );
    return {
      r,
      bible: [...(s.list() as string[])].map((id) => s.get(id))[0] as
        | Record<string, unknown>
        | undefined,
    };
  };

  test("a CoC campaign needs no level band, and keeps its era", async () => {
    const { r, bible } = await call({ system: "coc7", era: "1920 年代波士顿" });
    expect(r).not.toMatchObject({ isError: true });
    expect(bible).toMatchObject({ system: "coc7", era: "1920 年代波士顿" });
    expect(bible!["levelBand"]).toBeUndefined();
  });

  test("a D&D campaign still needs its level band", async () => {
    const missing = await call({ system: "dnd5e" });
    expect(missing.r).toMatchObject({ isError: true });
    expect(JSON.stringify(missing.r)).toContain("等级区间");
    expect(missing.bible).toBeUndefined();
    const ok = await call({ system: "dnd5e", minLevel: 1, maxLevel: 5 });
    expect(ok.bible).toMatchObject({ system: "dnd5e", levelBand: [1, 5] });
  });
});
